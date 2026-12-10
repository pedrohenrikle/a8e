import { startAppServer } from "./app-server";

const port = Number(process.env.API_PORT || process.env.PORT || 3457);
const server = startAppServer({ port, strictPort: true });

console.log(`[a8e] Dev API server listening on http://127.0.0.1:${server.port}`);
