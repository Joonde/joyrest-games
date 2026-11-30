// Только для CI. TLS на loopback позволяет проверить настоящие Secure-cookie гостя и экрана.
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { join } from "node:path";

const certDir = process.argv[2];
const tls = { key: readFileSync(join(certDir, "key.pem")), cert: readFileSync(join(certDir, "cert.pem")) };

createServer(tls, (incoming, outgoing) => {
  const upstream = request({
    hostname: "127.0.0.1",
    port: 8080,
    method: incoming.method,
    path: incoming.url,
    headers: incoming.headers,
  }, (response) => {
    outgoing.writeHead(response.statusCode, response.headers);
    response.pipe(outgoing);
  });
  upstream.on("error", () => {
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(502).end();
  });
  outgoing.on("close", () => upstream.destroy());
  incoming.pipe(upstream);
}).listen(8443, "127.0.0.1");
