export {};

const apiPort = process.env.API_PORT || "3457";
const webPort = process.env.PORT || "3456";

console.log(`Starting LocalDiagram dev environment...`);
console.log(`  API server: http://127.0.0.1:${apiPort}`);
console.log(`  Web UI:     http://127.0.0.1:${webPort}`);

const server = Bun.spawn(["bun", "--watch", "src/server/index.ts"], {
  env: { ...process.env, API_PORT: apiPort },
  stdout: "inherit",
  stderr: "inherit",
});

const web = Bun.spawn(["bunx", "vite", "--port", webPort], {
  env: { ...process.env, API_PORT: apiPort, PORT: webPort },
  stdout: "inherit",
  stderr: "inherit",
});

const shutdown = () => {
  server.kill();
  web.kill();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await Promise.race([server.exited, web.exited]);
shutdown();
