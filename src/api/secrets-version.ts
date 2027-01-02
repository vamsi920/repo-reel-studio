/**
 * Bumped whenever this tab saves, renames or deletes a secret, so readers
 * that cache the saved-secret names (chat-secret-sync) know to re-read.
 * Kept free of imports: secrets-service bumps it synchronously, without
 * waiting on (or creating a cycle with) the modules that read it.
 */
let secretsVersion = 0;

export function bumpSecretsVersion(): void {
  secretsVersion += 1;
}

export function getSecretsVersion(): number {
  return secretsVersion;
}
