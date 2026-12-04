// Manual, free-quota Codespaces validation only. Never run against a merchant DB.
import { createServer, connect } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";

const expected = "postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev";
if (process.env.CODESPACES !== "true" || process.env.DATABASE_URL !== expected) {
  throw new Error("Expected the dedicated Codespaces Compose development environment");
}
if (!existsSync("node_modules/prisma/build/index.js")) throw new Error("Run npm ci --ignore-scripts first");

const maintenance = new URL(expected);
maintenance.pathname = "/postgres";
const sockets = new Set();
const relay = createServer(socket => {
  const upstream = connect({host:"postgres",port:5432});
  for (const stream of [socket,upstream]) {
    sockets.add(stream);
    stream.on("close",()=>sockets.delete(stream));
    stream.on("error",()=>{socket.destroy();upstream.destroy();});
  }
  socket.on("close",()=>upstream.destroy());
  upstream.on("close",()=>socket.destroy());
  socket.pipe(upstream).pipe(socket);
});
const children = new Set();
let interrupted = false;
let created = false;

function run(args, databaseUrl, input) {
  if (interrupted) throw new Error("Interrupted");
  // Pass only synthetic DB credentials, not Shopify or GitHub secrets.
  const env = {
    PATH:process.env.PATH ?? "",
    HOME:process.env.HOME ?? "",
    LANG:process.env.LANG ?? "C.UTF-8",
    DATABASE_URL:databaseUrl,
    NODE_OPTIONS:"--experimental-strip-types",
    CI:"true",
  };
  return new Promise((resolve,reject)=>{
    const child = spawn(process.execPath,args,{env,stdio:["pipe","inherit","inherit"]});
    children.add(child);
    child.on("error",reject);
    child.on("close",code=>{
      children.delete(child);
      if(code===0) resolve();
      else reject(new Error("Validation subprocess failed"));
    });
    child.stdin.on("error",()=>{});
    child.stdin.end(input);
  });
}
const prisma = (args,url,input) => run(["node_modules/prisma/build/index.js",...args],url,input);

function stop() {
  interrupted = true;
  for(const child of children) child.kill("SIGTERM");
}
process.once("SIGINT",stop);
process.once("SIGTERM",stop);
try {
  relay.listen(0,"127.0.0.1");
  await once(relay,"listening");
  const address=relay.address();
  if (!address || typeof address==="string") throw new Error("Missing loopback address");
  const url=new URL(expected);
  url.hostname="127.0.0.1";
  url.port=String(address.port);
  url.pathname="/b2b_test";
  const testUrl=url.toString();

  // CREATE must fail if the name already exists. Never reuse or delete an existing DB.
  await prisma(["db","execute","--stdin","--url",maintenance.toString()],maintenance.toString(),'CREATE DATABASE "b2b_test";');
  created=true;
  await prisma(["generate"],testUrl);
  await prisma(["migrate","deploy"],testUrl);
  await run(["--test","--test-concurrency=1",
    "tests/postgres.integration.mjs",
    "tests/session-storage.integration.mjs",
    "tests/tenant-lifecycle.integration.mjs",
    "tests/uninstall-inbox.integration.mjs",
    "tests/reconcile.integration.mjs",
    "tests/reconcile-worker.integration.mjs",
    "tests/sync-persistence.integration.mjs"],testUrl);
  console.log("Fresh synthetic PostgreSQL integration suite passed.");
} finally {
  for (const stream of sockets) stream.destroy();
  relay.close();
  // If interrupted or the CREATE result is uncertain, leave the DB for manual review.
  if(created && !interrupted) {
    await prisma(["db","execute","--stdin","--url",maintenance.toString()],maintenance.toString(),'DROP DATABASE "b2b_test";');
    console.log("Disposable test database removed.");
  } else if(interrupted) {
    console.error("Interrupted: inspect the disposable database before retrying; no existing DB was deleted.");
  }
}
