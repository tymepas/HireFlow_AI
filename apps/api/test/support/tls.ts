import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";

// Node can read X.509 certificates but not create them. These few DER helpers avoid
// both a dependency and a private key in the repository.
const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  // DER allows only the shortest form of a length, and macOS checks that.
  const size =
    body.length < 0x80
      ? [body.length]
      : body.length < 0x100
        ? [0x81, body.length]
        : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const sequence = (...parts: Buffer[]) => der(0x30, ...parts);
const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
const octets = (content: Buffer) => der(0x04, content);
const TRUE = der(0x01, Buffer.from([0xff]));
const ECDSA_SHA256 = sequence(oid("2a8648ce3d040302"));

const name = (commonName: string) =>
  sequence(der(0x31, sequence(oid("550403"), der(0x0c, Buffer.from(commonName)))));
const time = (date: Date) =>
  der(0x17, Buffer.from(`${date.toISOString().slice(2, 19).replace(/[-:T]/g, "")}Z`));

const DAY = 86_400_000;
let serial = 1;

function certificate(subject: string, publicKey: KeyObject, issuer: string, key: KeyObject, extensions: Buffer[]) {
  const now = Date.now();
  serial += 1;
  const content = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([serial])),
    ECDSA_SHA256,
    name(issuer),
    sequence(time(new Date(now - DAY)), time(new Date(now + DAY))),
    name(subject),
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, sequence(...extensions)),
  );
  const signature = der(0x03, Buffer.from([0]), sign("sha256", content, key));
  const body = sequence(content, ECDSA_SHA256, signature).toString("base64");
  return `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)?.join("\n")}\n-----END CERTIFICATE-----\n`;
}

/** A throwaway certificate authority. */
export function createAuthority(commonName: string) {
  const ca = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const isAuthority = sequence(oid("551d13"), TRUE, octets(sequence(TRUE)));
  const signsCertificates = sequence(oid("551d0f"), TRUE, octets(der(0x03, Buffer.from([2, 0x04]))));
  return {
    certificate: certificate(commonName, ca.publicKey, commonName, ca.privateKey, [isAuthority, signsCertificates]),
    issue(host: string) {
      const server = generateKeyPairSync("ec", { namedCurve: "P-256" });
      const forHost = sequence(oid("551d11"), octets(sequence(der(0x82, Buffer.from(host)))));
      const isServer = sequence(oid("551d25"), octets(sequence(oid("2b06010505070301"))));
      return {
        cert: certificate(host, server.publicKey, commonName, ca.privateKey, [forHost, isServer]),
        key: server.privateKey.export({ type: "pkcs8", format: "pem" }),
      };
    },
  };
}

const SSL_REQUEST = 80_877_103;

/**
 * Answers like a PostgreSQL server with TLS until the client sends its login, then
 * hangs up. `reached()` tells how far clients got: a login means the server was trusted.
 */
export async function startTlsServer(identity: { cert: string; key: string | Buffer }) {
  const secureContext = createSecureContext(identity);
  let furthest: "nothing" | "connection" | "login" | "plaintext login" = "nothing";
  const server = createServer((socket) => {
    if (furthest === "nothing") furthest = "connection";
    socket.on("error", () => undefined);
    socket.once("data", (data) => {
      if (data.length !== 8 || data.readInt32BE(4) !== SSL_REQUEST) {
        furthest = "plaintext login";
        socket.destroy();
        return;
      }
      socket.write("S");
      const secure = new TLSSocket(socket, { isServer: true, secureContext });
      secure.on("error", () => undefined);
      secure.once("data", () => {
        furthest = "login";
        secure.destroy();
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    reached: () => furthest,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}
