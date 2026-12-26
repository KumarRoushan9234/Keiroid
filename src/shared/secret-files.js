// Files that hold keys or passwords. Agents never upload these, whatever the user answers: a quick Allow would hand them over.
// Told by name, by folder, and by a private key inside.

/** Its own name says so. */
const NAMES = [
  /^\.env(\.(?!(example|sample|template|dist)$).+)?$/, /^(?!(example|sample|template)\.).+\.env$/, /^\.envrc$/, // settings with keys; the examples hold none
  /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?(?!.*\.pub$)([._-].*)?$/, /\.(pem|key|pfx|p12|p8|ppk|jks|keystore|asc|gpg|kdbx?|agilekeychain|opvault|1pux|ovpn|tfstate|tfvars)$/,
  /^[._]netrc$/, /^\.(npmrc|pypirc|pgpass|git-credentials|htpasswd|dockercfg|my\.cnf|boto|s3cfg|vault-token)$/, /^\.?(bash|zsh|python|psql|mysql|node_repl)_history$/, /^consolehost_history\.txt$/,
  /^\.?credentials(\.(json|ya?ml|toml|ini|csv|db))?$/, /^\.?secrets?\.(json|ya?ml|toml|ini|txt|env)$/, /^(client_secret|service[-_]?account).*\.json$/, /^application_default_credentials\.json$/,
  /^wallet\.dat$/, /^(passwords?|logins?)\.(csv|txt|json|xlsx?)$/,
  // What browsers keep passwords, cookies and their keys in.
  /^(login data( for account)?|cookies|web data|local state)(-journal|-wal)?$/, /^(key[34]\.db|cert9\.db|logins(-backup)?\.json|cookies\.sqlite(-wal)?|signons\.sqlite|cookies\.binarycookies)$/,
];

/** Everything in it is kept for keys and passwords. */
const FOLDERS = [
  /\/\.(ssh|aws|azure|gnupg|kube|docker|password-store)\//, /\/(\.config\/)?gcloud\//, /\/\.config\/(gh|op)\//, /\/github cli\//, /\/library\/keychains\//, /\/\.local\/share\/keyrings\//,
  /\/microsoft\/(credentials|protect|vault|crypto|systemcertificates)\//, /\/windows\/system32\/config\//, /^\/etc\/(shadow|sudoers|ssl\/private)/, /\/\.(codex|gemini)\/(auth|oauth_creds)\.json$/,
];

/** How much of a file is looked at for a private key. */
export const KEY_PEEK_BYTES = 64 * 1024;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----|^PuTTY-User-Key-File-\d/m;

/**
 * Whether a file holds keys or passwords. @param {string} file  Its real, full path. @param {string} [start]  How it begins, as text.
 */
export function isSecretFile(file, start = '') {
  const plain = file.replace(/\\/g, '/').toLowerCase();
  const name = plain.slice(plain.lastIndexOf('/') + 1);
  // A Keynote deck ends in .key too; it is a zip.
  if (name.endsWith('.key') && start.startsWith('PK')) return false;
  return NAMES.some((re) => re.test(name)) || FOLDERS.some((re) => re.test(plain)) || PRIVATE_KEY.test(start);
}
