// The phone gives a page its microphone and Bluetooth only over https, so this
// computer makes its own certificate. The authority may sign this one name only.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export function certificate(dir, host) {
  const f = name => join(dir, name);
  const saved = existsSync(f('host')) ? readFileSync(f('host'), 'utf8') : '';
  if (saved !== host || !existsSync(f('server.pem'))) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(f('ca.cnf'), `[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=Pika ${host}
[ext]
basicConstraints=critical,CA:true,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
nameConstraints=critical,permitted;DNS:${host}
`);
    writeFileSync(f('server.cnf'), `basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:${host}
`);
    const openssl = (...args) => execFileSync('openssl', args, { stdio: 'pipe' });
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '800', '-config', f('ca.cnf'), '-keyout', f('ca.key'), '-out', f('ca.pem'));
    openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', `/CN=${host}`, '-config', f('ca.cnf'), '-keyout', f('server.key'), '-out', f('server.csr'));
    openssl('x509', '-req', '-sha256', '-days', '800', '-in', f('server.csr'), '-CA', f('ca.pem'), '-CAkey', f('ca.key'), '-set_serial', String(Date.now()), '-extfile', f('server.cnf'), '-out', f('server.pem'));
    openssl('x509', '-in', f('ca.pem'), '-outform', 'der', '-out', f('ca.cer'));
    rmSync(f('ca.key')); // nobody can sign anything else with this authority
    chmodSync(f('server.key'), 0o600);
    writeFileSync(f('host'), host);
  }
  return { key: readFileSync(f('server.key')), cert: readFileSync(f('server.pem')), authority: readFileSync(f('ca.cer')) };
}
