const STOPWORDS = new Set(
  (
    'a an the and or but if then else of to in on at by for from with without into onto over under ' +
    'is are was were be been being am it its this that these those there here as not no nor so too very ' +
    'we our us you your they them their he she his her i me my can could would should will shall may might ' +
    'do does did done have has had having after before since until while when where which who whom what why how ' +
    'all any some each every more most other such only own same than just also again about'
  ).split(' '),
);

const SYNONYM_GROUPS: Record<string, string[]> = {
  cert: ['cert', 'certs', 'certificate', 'certificates', 'tls', 'ssl', 'x509'],
  expire: ['expire', 'expired', 'expires', 'expiry', 'expiring', 'expiration'],
  '5xx': ['5xx', '500', '502', '503', '504'],
  db: ['db', 'database', 'databases', 'postgres', 'postgresql', 'mysql', 'rds'],
  deploy: ['deploy', 'deployed', 'deploys', 'deployment', 'deployments', 'release', 'released', 'releases', 'rollout', 'ship', 'shipped', 'shipping'],
  rollback: ['rollback', 'rollbacks', 'revert', 'reverted', 'reverting'],
  cache: ['cache', 'cached', 'caches', 'caching', 'redis', 'memcached'],
  connection: ['connection', 'connections', 'conn', 'conns'],
  latency: ['latency', 'slow', 'slowness', 'sluggish'],
  queue: ['queue', 'queues', 'queued', 'backlog', 'sqs', 'kafka'],
  dns: ['dns', 'resolver', 'resolvers', 'hostname', 'hostnames', 'nxdomain'],
  timeout: ['timeout', 'timeouts', 'timed'],
  login: ['login', 'logins', 'logon', 'signin'],
  disk: ['disk', 'disks', 'storage', 'volume'],
};

const SYNONYMS = new Map<string, string>(
  Object.entries(SYNONYM_GROUPS).flatMap(([canonical, words]) => words.map((w) => [w, canonical] as const)),
);

export function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ss')) return word;
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s')) return word.slice(0, -1);
  return word;
}

export interface TokenizeOptions {
  synonyms?: boolean;
}

const PHRASES: Array<[RegExp, string]> = [
  [/\broll(?:ed|ing)?[\s-]+back\b/g, 'rollback'],
  [/\btim(?:e|ed|ing)[\s-]+out\b/g, 'timeout'],
  [/\b(?:sign(?:ed|ing)?|log(?:ged|ging)?)[\s-]+in\b/g, 'login'],
  [/\b(?:new|latest)\s+(?:build|version|release)\b/g, 'deploy'],
  [/\bwent\s+(?:out|live)\b/g, 'deploy'],
  [/\bconnection\s+(?:is\s+)?not\s+(?:private|secure)\b/g, 'cert'],
  [/\bsecure\s+(?:connection|negotiation)\b/g, 'cert'],
  [/\bhandshakes?\b/g, 'cert'],
  [/\b(?:validity|no\s+longer\s+valid|not\s+(?:yet\s+)?valid|lapsed?)\b/g, 'expire'],
  [/\b(?:too\s+many\s+(?:clients|connections)|client\s+limit|connection\s+slots|max_connections|max\s+clients)\b/g, 'connlimit'],
];

function joinPhrases(text: string): string {
  return PHRASES.reduce((acc, [pattern, joined]) => acc.replace(pattern, joined), text);
}

export function tokenize(text: string, options: TokenizeOptions = {}): string[] {
  const lower = text.toLowerCase();
  return (options.synonyms ? joinPhrases(lower) : lower)
    .split(/[^a-z0-9]+/)
    .filter((raw) => raw.length > 1 && !STOPWORDS.has(raw))
    .map((raw) => normalise(raw, options.synonyms ?? false));
}

function normalise(raw: string, synonyms: boolean): string {
  const stemmed = stem(raw);
  if (!synonyms) return stemmed;
  return SYNONYMS.get(raw) ?? SYNONYMS.get(stemmed) ?? stemmed;
}
