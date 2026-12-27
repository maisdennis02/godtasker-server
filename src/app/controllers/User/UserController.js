import * as Yup from 'yup';
import { Op } from 'sequelize';

import User from '../../models/User';
import File from '../../models/File';
import Message from '../../models/Message';
import Task from '../../models/Task';
import { ONBOARDING_SENDER_EMAIL, sendWelcomeTask } from '../../../lib/onboarding';
import ChatMessage from '../../models/ChatMessage';
import { loadCurrentUser } from '../../utils/currentUser';
import { publicUsers } from '../../utils/publicUser';
import { HEARD_FROM, signupSource } from '../../utils/signupSource';

// What a person may change about their own account through PUT /users (the
// password is handled apart). Everything else on the record is either identity
// (email, google_id, apple_id) or written by the server (points, flags, blocks,
// canceled_at), and conversations and tasks are matched by email.
const EDITABLE_FIELDS = [
  'first_name',
  'last_name',
  'user_name',
  'hint',
  'phonenumber',
  'birth_date',
  'gender',
  'bio',
  'instagram',
  'linkedin',
  'occupation',
  'locale',
  'avatar_id',
  'heard_from',
];

class UserController {
  async store(req, res) {
    const schema = Yup.object().shape({
      user_name: Yup.string().required(),
      email: Yup.string()
        .email()
        .required(),
      password: Yup.string()
        .min(8)
        .required(),
    });

    if (!(await schema.isValid(req.body))) {
      return res.status(400).json({ error: 'Create User fail: Schema error' });
    }

    const { subscriber, user_name, hint, email, password, bio, locale } =
      req.body;

    const userExists = await User.findOne({ where: { email } });
    if (userExists) {
      return res
        .status(400)
        .json({ error: 'Create User fail: Email already exists.' });
    }

    // password (VIRTUAL) triggers the beforeSave hook -> password_hash.
    const user = await User.create({
      subscriber,
      user_name,
      hint,
      email,
      password,
      // Everyone starts at 0; points only come from finishing tasks.
      points: 0,
      bio,
      // Device/browser language, so the welcome task (and pushes) come out in
      // the right language from the first minute.
      locale: typeof locale === 'string' ? locale.slice(0, 16) : null,
      signup_source: signupSource(req.body.source),
    });

    await sendWelcomeTask(user, user.locale);

    return res.json({ user });
  }

  async update(req, res) {
    const user = await User.findByPk(req.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const { password, oldPassword, heard_from } = req.body;
    if (heard_from !== undefined && !HEARD_FROM.includes(heard_from)) {
      return res.status(400).json({ error: 'Validation failed' });
    }
    const changes = Object.fromEntries(
      EDITABLE_FIELDS.filter(field => req.body[field] !== undefined).map(field => [
        field,
        req.body[field],
      ])
    );

    // Changing the password requires proving knowledge of the current one.
    // Google-only accounts have no hash yet, so their first password is set
    // without one (the bearer token already proves ownership).
    if (password) {
      const hasPassword = !!user.password_hash;
      if (hasPassword && (!oldPassword || !(await user.checkPassword(oldPassword)))) {
        return res.status(401).json({ error: 'Current password is incorrect' });
      }
      if (String(password).length < 8) {
        return res
          .status(400)
          .json({ error: 'New password must be at least 8 characters' });
      }
    }

    await user.update(password ? { ...changes, password } : changes);

    const refreshed = await User.findByPk(req.userId, {
      include: [
        {
          model: File,
          as: 'avatar',
          attributes: ['id', 'path', 'url'],
        },
      ],
    });

    const { id, first_name, last_name, user_name, email, avatar } = refreshed;
    return res.json({ id, first_name, last_name, user_name, email, avatar });
  }

  async index(req, res) {
    const me = await loadCurrentUser(req, res);
    if (!me) return null;
    const users = await User.findAll({
      // The onboarding system account isn't a person to follow or chat with.
      where: { canceled_at: null, email: { [Op.ne]: ONBOARDING_SENDER_EMAIL } },
      include: [{ model: File, as: 'avatar', attributes: ['name', 'path', 'url'] }],
    });
    return res.json(publicUsers(users, me));
  }

  async delete(req, res) {
    const { id } = req.params;

    // Only the account owner may delete it. Without this, any authenticated
    // user could delete any other account by guessing its id (IDOR).
    if (Number(id) !== req.userId) {
      return res.status(403).json({ error: 'You can only delete your own account' });
    }

    const user = await User.findByPk(id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    // Conversations and chat messages are keyed by plain email (no FK), so a
    // bare user.destroy() would leave ghost threads that resurface in other
    // people's lists. Wrap the cleanup + delete in one transaction so a
    // mid-way failure can't half-delete the account.
    const { email } = user;
    await User.sequelize.transaction(async transaction => {
      await ChatMessage.destroy({
        where: {
          [Op.or]: [{ sender_email: email }, { recipient_email: email }],
        },
        transaction,
      });
      await Message.destroy({
        where: {
          [Op.or]: [{ user_email: email }, { worker_email: email }],
        },
        transaction,
      });
      // Tasks the user sent or received go with the account. The deletion page
      // promises other people only that their tasks "may" remain, and a task
      // with one side missing never shows up in anyone's lists anyway (the
      // list queries inner-join both parties), so keeping them just leaves
      // ghosts behind foreign-key rows.
      await Task.destroy({
        where: { [Op.or]: [{ requester_id: user.id }, { assignee_id: user.id }] },
        transaction,
      });
      // Follow rows: following_id side cascades on delete, but the follower_id
      // side is SET NULL — drop both so no orphaned (null, x) rows linger.
      await User.sequelize.query(
        'DELETE FROM user_followers WHERE follower_id = :id OR following_id = :id',
        { replacements: { id: user.id }, transaction }
      );
      await user.destroy({ transaction });
    });

    return res.json({ deleted: true, id });
  }
}

export default new UserController();
