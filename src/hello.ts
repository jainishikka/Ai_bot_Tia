import { platform, version } from "node:process";

const message = `Node ${version} on ${platform}`;
console.log(message);