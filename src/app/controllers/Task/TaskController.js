import { Op } from 'sequelize';
import { startOfHour, isBefore, subDays } from 'date-fns';
import pushText, { pushDate } from '../../../lib/pushText';

import User from '../../models/User';
import Task from '../../models/Task';
import File from '../../models/File';
import { subtaskProgress } from '../../utils/subtasks';
import { toDateOrNull } from '../../utils/dates';
import { isBlockedBetween } from '../../utils/blocks';
import { loadTaskFor } from '../../utils/taskAccess';
import { clampTaskPoints } from '../../utils/points';
import { emitTaskChanged } from '../../../lib/taskEvents';
import { parseLocation, locationColumns } from '../../utils/location';
import { sendPush } from '../../../lib/push';

const LOCATION_FIELDS = [
  'location_lat',
  'location_lng',
  'location_label',
  'location_required',
];

class TaskController {
  async store(req, res) {
    const {
      assignee_email,
      name,
      description,
      sub_task_list,
      task_attributes,
      status,
      points,
      confirm_photo,
      approval_required,
      start_date,
      due_date,
    } = req.body;

    const requester = await User.findByPk(req.userId);
    if (!requester || !requester.email) {
      return res
        .status(400)
        .json({ error: 'Create failed: User does not exist.' });
    }

    const assignee = await User.findOne({ where: { email: assignee_email } });
    if (!assignee) {
      return res
        .status(400)
        .json({ error: 'Create failed: Assignee does not exist.' });
    }

    // Blocking must actually block: no tasks in either direction.
    if (isBlockedBetween(requester, assignee)) {
      return res
        .status(403)
        .json({ error: 'You cannot send tasks to this user' });
    }

    const startsAt = toDateOrNull(start_date);
    const dueAt = toDateOrNull(due_date);

    if (startsAt && isBefore(startOfHour(startsAt), subDays(new Date(), 1))) {
      return res.status(400).json({ error: 'Past dates are not permitted' });
    }

    const place = parseLocation(req.body);
    if (place.error) return res.status(400).json({ error: place.error });

    const task = await Task.create({
      ...locationColumns(place.location),
      requester_id: req.userId,
      requester_email: requester.email,
      assignee_id: assignee.id,
      assignee_email,
      name,
      description,
      sub_task_list,
      task_attributes,
      status,
      status_bar: subtaskProgress(sub_task_list),
      points: clampTaskPoints(points),
      confirm_photo,
      approval_required: !!approval_required,
      start_date: startsAt,
      due_date: dueAt,
    });

    const parsedDueDate = dueAt ? pushDate(assignee, dueAt) : null;

    emitTaskChanged(task, 'created');

    if (assignee.notification_token) {
      // Copy is localized for the recipient (users.locale), not the sender.
      const createdLabel = pushText(assignee, 'newTask');
      const pushBody = parsedDueDate
        ? `${createdLabel}: ${name} | ${pushText(assignee, 'due')} ${parsedDueDate}`
        : `${createdLabel}: ${name}`;
      const pushMessage = {
        notification: {
          title: `${requester.user_name}`,
          body: pushBody,
        },
        data: {
          channelId: 'godtaskerChannel01',
          title: `${requester.user_name}`,
          message: pushBody,
        },
        android: { notification: { sound: 'default' } },
        apns: { payload: { aps: { sound: 'default' } } },
        token: assignee.notification_token,
      };

      // Fire-and-forget — don't block the response on FCM.
      sendPush(pushMessage);
    }

    return res.json(task);
  }

  async index(req, res) {
    const { assigneeNameFilter } = req.query;
    const tasks = await Task.findAll({
      where: { requester_id: req.userId },
      include: [
        {
          model: User,
          as: 'assignee',
          attributes: ['id', 'user_name', 'email'],
          where: {
            user_name: { [Op.like]: `%${assigneeNameFilter}%` },
          },
          include: [
            {
              model: File,
              as: 'avatar',
              attributes: ['name', 'path', 'url'],
            },
          ],
        },
      ],
    });
    return res.json(tasks);
  }

  async update(req, res) {
    const { id } = req.params;
    const {
      name,
      description,
      sub_task_list,
      task_attributes,
      score,
      status,
      status_bar,
      confirm_photo,
      approval_required,
      start_date,
      initiated_at,
      canceled_at,
      due_date,
    } = req.body;

    const task = await loadTaskFor(Task, id, req, res);
    if (!task) return res;

    // How a task is finished is the requester's call. Sending the current value
    // back is fine, so a client may still echo the whole task.
    const changes = (next, current) => next !== undefined && !!next !== !!current;
    if (
      task.requester_id !== req.userId &&
      (changes(confirm_photo, task.confirm_photo) ||
        changes(approval_required, task.approval_required))
    ) {
      return res.status(403).json({
        error: 'Only the requester can change the photo and approval options.',
      });
    }

    // A task spawned from an offering with a fixed duration keeps due locked
    // to start + duration, whatever due the client sends.
    let nextStart = start_date === undefined ? undefined : toDateOrNull(start_date);
    let nextDue = due_date === undefined ? undefined : toDateOrNull(due_date);
    if (task.duration_minutes) {
      const effectiveStart = nextStart === undefined ? task.start_date : nextStart;
      nextDue = effectiveStart
        ? new Date(new Date(effectiveStart).getTime() + task.duration_minutes * 60000)
        : null;
    }

    // The place is only touched when the body mentions it, and then as a
    // whole: the four fields describe one thing. Only the requester may change
    // it — the assignee could otherwise drop the "be there" requirement.
    let placeColumns = {};
    if (LOCATION_FIELDS.some(field => req.body[field] !== undefined)) {
      if (task.requester_id !== req.userId) {
        return res
          .status(403)
          .json({ error: 'Only the requester can change the location.' });
      }
      const place = parseLocation({
        location_lat: task.location_lat,
        location_lng: task.location_lng,
        location_label: task.location_label,
        location_required: task.location_required,
        ...req.body,
      });
      if (place.error) return res.status(400).json({ error: place.error });
      placeColumns = locationColumns(place.location);
    }

    const updated = await task.update({
      ...placeColumns,
      name,
      description,
      sub_task_list,
      task_attributes,
      score,
      status,
      confirm_photo,
      approval_required,
      // Derive progress from the subtasks when they're part of the update;
      // otherwise honor the value the client sent.
      status_bar:
        sub_task_list !== undefined ? subtaskProgress(sub_task_list) : status_bar,
      start_date: nextStart,
      initiated_at,
      canceled_at,
      due_date: nextDue,
    });

    emitTaskChanged(updated, 'updated');

    return res.json(updated);
  }

  async delete(req, res) {
    const { id } = req.params;
    const task = await loadTaskFor(Task, id, req, res);
    if (!task) return res;

    await task.destroy();
    // The instance keeps its ids after destroy, so both parties still get told.
    emitTaskChanged(task, 'deleted');
    return res.json({ deleted: true, id });
  }
}

export default new TaskController();
