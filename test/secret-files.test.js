import assert from 'node:assert/strict';
import test from 'node:test';
import { isSecretFile } from '../src/shared/secret-files.js';

const HOME = 'C:\\Users\\Ada\\';

test('files with keys or passwords are told by their name or folder', () => {
  for (const file of ['app\\.env', 'app\\.env.local', 'app\\.ENV.Production', 'app\\prod.env', '.ssh\\id_ed25519', 'Desktop\\id_rsa', 'Desktop\\id_rsa.bak', '.ssh\\config', 'certs\\server.pem', 'certs\\my.key',
    'sign.pfx', 'vault.kdbx', '.npmrc', '.git-credentials', '.aws\\credentials', '.kube\\config', 'client_secret_12.json', 'service-account.json', 'infra\\terraform.tfstate', '.claude\\.credentials.json', '.codex\\auth.json',
    'Downloads\\Passwords.csv', 'AppData\\Local\\Google\\Chrome\\User Data\\Default\\Login Data', 'AppData\\Local\\Google\\Chrome\\User Data\\Default\\Network\\Cookies', 'AppData\\Local\\Google\\Chrome\\User Data\\Local State',
    'AppData\\Roaming\\Mozilla\\Firefox\\Profiles\\x.default\\logins.json', 'AppData\\Roaming\\Mozilla\\Firefox\\Profiles\\x.default\\key4.db', 'AppData\\Roaming\\Microsoft\\Credentials\\DFBE']) {
    assert.ok(isSecretFile(HOME + file), file);
  }
  for (const file of ['/home/ada/.ssh/id_rsa', '/etc/shadow', '/Users/ada/Library/Keychains/login.keychain-db', '/home/ada/.config/gcloud/access_tokens.db']) assert.ok(isSecretFile(file), file);
});

test('a private key is found whatever the file is called', () => {
  for (const kind of ['', 'RSA ', 'OPENSSH ']) assert.ok(isSecretFile(`${HOME}notes.txt`, `hello\n-----BEGIN ${kind}PRIVATE KEY-----\nabc`), kind);
  assert.ok(isSecretFile(`${HOME}notes.txt`, 'PuTTY-User-Key-File-3: ssh-ed25519'));
  assert.ok(!isSecretFile(`${HOME}cert.crt`, '-----BEGIN CERTIFICATE-----'));
});

test('ordinary files are not refused', () => {
  for (const file of ['Pictures\\photo.png', 'Documents\\CV.pdf', 'app\\.env.example', 'app\\.env.sample', 'app\\example.env', '.ssh-notes\\readme.md', 'Desktop\\id_rsa.pub', 'environment.txt', 'keyboard.jpg', 'cookies.png', 'cookies recipe.docx',
    'data\\web data.xlsx', 'src\\credentials.test.js', 'password-policy.pdf', 'package.json', 'my_key_points.docx']) assert.ok(!isSecretFile(HOME + file), file);
  assert.ok(!isSecretFile(`${HOME}Slides.key`, 'PK\u0003\u0004'), 'a Keynote deck');
});
