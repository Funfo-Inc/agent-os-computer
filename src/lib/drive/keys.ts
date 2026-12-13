import "server-only";

import { randomUUID } from "node:crypto";

/**
 * Per-tenant R2 key layout for the user-facing /drive feature.
 *
 * Keys are opaque (they reference object ids, not filenames or folder paths)
 * so that rename/move never has to touch R2. The tenant prefix gives every
 * tenant an isolated folder inside the shared bucket.
 *
 *   tenants/<tenantId>/drive/<objectId>
 */
export function tenantDriveKey(tenantId: string, objectId: string): string {
  return `tenants/${tenantId}/drive/${objectId}`;
}

/**
 * The id and R2 key of a file row that is about to be created, decided
 * together so the row is inserted with its real key.
 *
 * Every upload path used to insert the row with the placeholder key `pending`, read the
 * id the database made up, and set the real key in a second statement.
 * `drive_objects` is `unique (r2_bucket, r2_key)` and every tenant shares one
 * bucket, so only ONE row in the whole product could be between those two
 * statements at a time: a second upload starting a few milliseconds later hit
 * `duplicate key value violates unique constraint
 * "drive_objects_r2_bucket_r2_key_key"`. A Lark message with five photos
 * reserves four at once, and lost the durable copy of one or two of them most
 * days (39 times in a week on one agent computer, 2026-11); dropping several
 * files into the web chat did the same. Two routes also reported the clash as
 * "a sibling with this name already exists". And a row left on the placeholder
 * (a copy that failed, a request killed between the statements) would have
 * blocked every upload for everyone until someone deleted it by hand.
 *
 * Never insert a file row with a placeholder key: call this first.
 */
export function newDriveObjectLocation(tenantId: string): { id: string; key: string } {
  const id = randomUUID();
  return { id, key: tenantDriveKey(tenantId, id) };
}

/**
 * Prefix used for listing/cleanup of a tenant's drive. Trailing slash so
 * `startsWith()` checks are unambiguous.
 */
export function tenantDrivePrefix(tenantId: string): string {
  return `tenants/${tenantId}/drive/`;
}
