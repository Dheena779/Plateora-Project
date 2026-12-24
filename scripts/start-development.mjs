// Development data is intentionally separate from the installed restaurant profile.
process.env.PORT=process.env.PORT||'4273';
console.log('Plateora DEVELOPMENT SERVER — separate test database; not the installed master account store.');
await import('../server/index.mjs');
