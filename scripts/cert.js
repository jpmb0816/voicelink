'use strict';
// Makes a self-signed HTTPS certificate in certs/ for this machine's LAN IPs (Linux, macOS, Windows).
// Usage: npm run cert   (add --force to replace an existing one)
const fs = require('fs'), os = require('os'), path = require('path'), selfsigned = require('selfsigned');
const dir = path.join(__dirname, '../certs'), key = path.join(dir, 'key.pem'), crt = path.join(dir, 'cert.pem');
if (fs.existsSync(key) && !process.argv.includes('--force')) { console.log('certs/ already has a certificate (use --force to replace it).'); process.exit(0); }
const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4').map((i) => i.address);
const until = new Date(); until.setFullYear(until.getFullYear() + 10);
selfsigned.generate([{ name: 'commonName', value: 'voicelink' }], {
  keySize: 2048, notAfterDate: until,
  extensions: [{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 2, value: os.hostname() }, ...[...new Set(ips)].map((ip) => ({ type: 7, ip }))] }],
}).then((p) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(key, p.private, { mode: 0o600 }); fs.writeFileSync(crt, p.cert);
  console.log('Created certs/ for: localhost, ' + os.hostname() + ', ' + [...new Set(ips)].join(', '));
}).catch((e) => { console.error('Could not make the certificate: ' + e.message); process.exit(1); });
