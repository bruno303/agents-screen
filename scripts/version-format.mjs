const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

export function isVersion(value) {
  return VERSION_PATTERN.test(value);
}

export function parseVersion(value) {
  return value.split('.').map((part) => Number.parseInt(part, 10));
}

export function compareVersions(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) {
      return a[index] - b[index];
    }
  }
  return 0;
}

export function formatVersion([major, minor, patch]) {
  return `${major}.${minor}.${patch}`;
}
