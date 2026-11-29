import { startServer } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
const { app } = await startServer(port);
console.log(`QuickBattle server listening on ${port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
