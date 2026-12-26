// After a deploy: is the new version up and is every service answering?
// Usage: node scripts/check-deploy.js [https://godtasker-api.onrender.com]
// Exits 1 when something is failing or was not proven yet.
const base = process.argv[2] || 'https://godtasker-api.onrender.com';

(async () => {
  const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(30000) });
  const { commit, services = {} } = await res.json();
  console.log(`HTTP ${res.status} | commit ${commit}`);
  for (const [name, state] of Object.entries(services)) {
    console.log(`${state === 'ok' ? 'ok   ' : 'ALERT'} ${name}: ${state}`);
  }
  const bad = Object.values(services).some(state => state !== 'ok');
  process.exitCode = !res.ok || bad || Object.keys(services).length === 0 ? 1 : 0;
})().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
