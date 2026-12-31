const { test, beforeEach, after } = require('node:test');
const { assert, anon, resetDb, createUser, createTask, closeDb, User } = require('../support/helpers');

const TOKEN = 'stats-token-for-the-test-suite';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36';

beforeEach(async () => {
  await resetDb();
  process.env.STATS_TOKEN = TOKEN;
  process.env.STATS_EXCLUDE_EMAILS = '';
});
after(closeDb);

const beacon = (body, agent = CHROME) =>
  anon()
    .post('/c')
    .set('Content-Type', 'text/plain;charset=UTF-8')
    .set('User-Agent', agent)
    .send(typeof body === 'string' ? body : JSON.stringify(body));

const stats = (token = TOKEN) =>
  anon().get('/stats/marketing').set('Authorization', `Bearer ${token}`);

// The answer goes out before the row is written.
async function siteRows(expected) {
  for (let i = 0; i < 40; i += 1) {
    const { site } = (await stats()).body;
    if (site.reduce((sum, r) => sum + r.total, 0) >= expected) return site;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return (await stats()).body.site;
}

test('visits add up per day, page and source, and nothing else is stored', async () => {
  const visit = { page: '/', event: 'visit', source: 'www.Google.com' };
  assert.equal((await beacon(visit)).status, 204);
  await beacon(visit);
  await beacon({ page: '/missao', event: 'mission_created', source: 'dm-1204.' });
  await beacon({ page: '/', event: 'visit' });
  const rows = await siteRows(4);
  assert.deepEqual(
    rows.map(({ page, source, event, total }) => [page, source, event, total]).sort(),
    [
      ['/', 'direct', 'visit', 1],
      ['/', 'google.com', 'visit', 2],
      ['/missao', 'dm-1204', 'mission_created', 1],
    ]
  );
  assert.deepEqual(Object.keys(rows[0]).sort(), ['day', 'event', 'page', 'source', 'total']);
});

test('robots, unknown pages and broken bodies are ignored', async () => {
  const visit = { page: '/', event: 'visit' };
  await beacon(visit, 'Mozilla/5.0 (compatible; Googlebot/2.1)');
  await beacon({ page: '/m/abc123', event: 'visit' });
  await beacon({ page: '/', event: 'made_up' });
  for (const body of ['not json', 'null', '[]']) assert.equal((await beacon(body)).status, 204);
  await beacon(visit); // the only one that counts, sent last
  assert.equal((await siteRows(1)).length, 1);
});

test('the summary does not exist without the right token', async () => {
  assert.equal((await anon().get('/stats/marketing')).status, 404);
  assert.equal((await stats('wrong')).status, 404);
  process.env.STATS_TOKEN = '';
  assert.equal((await stats('')).status, 404);
  process.env.STATS_TOKEN = 'short';
  assert.equal((await stats('short')).status, 404);
});

test('activation: a task sent to someone else and finished by them', async () => {
  const [ana, bia, caio, dono] = [
    await createUser({ signup_source: 'google.com /' }),
    await createUser({ signup_source: 'google.com /missao', heard_from: 'friend' }),
    await createUser(),
    await createUser({ email: 'Dono@test.local', heard_from: 'ai' }),
  ];
  process.env.STATS_EXCLUDE_EMAILS = ' dono@test.local ';
  const done = { end_date: new Date() };
  const daysAgo = async (task, days) =>
    User.sequelize.query(
      `UPDATE tasks SET created_at = now() - interval '${days} days' WHERE id = ${task.id}`
    );

  await daysAgo(await createTask(ana, bia, done), 20);
  await daysAgo(await createTask(ana, bia), 10); // 10 days later: came back
  await createTask(bia, ana); // sent, not finished
  await createTask(caio, caio, done); // to oneself
  await createTask(caio, ana, { ...done, onboarding_step: 1 }); // welcome task
  await createTask(dono, ana, done); // left out

  const { body } = await stats();
  const row = source => {
    const { day, ...rest } = body.accounts.find(a => a.source === source);
    assert.match(day, /^\d{4}-\d\d-\d\d$/);
    return rest;
  };
  assert.deepEqual(row('google.com'), {
    source: 'google.com', signups: 2, sent: 2, sent_by_link: 0, activated: 1, returnable: 1, returned: 1,
  });
  assert.deepEqual(row('(unknown)'), {
    source: '(unknown)', signups: 1, sent: 0, sent_by_link: 0, activated: 0, returnable: 0, returned: 0,
  });
  assert.deepEqual(body.heard_from, [{ answer: 'friend', total: 1 }]);
  assert.equal(body.excluded_accounts, 2); // the owner and the system account
  assert.equal(JSON.stringify(body).includes('@'), false);
});

test('a finished task that was canceled does not activate', async () => {
  const [ana, bia] = [await createUser(), await createUser()];
  await createTask(ana, bia, { end_date: new Date(), canceled_at: new Date() });
  const [row] = (await stats()).body.accounts;
  assert.equal(row.sent, 1);
  assert.equal(row.activated, 0);
});
