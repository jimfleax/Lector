import type { EnqueueOperationInput, OutboxRecord, StoredEntityRecord } from "@lector/platform-web";
import type { OfflineMutationStore } from "../offline-adapter.js";

export type FakeOfflineStore = OfflineMutationStore & {
  readonly entities: Map<string, StoredEntityRecord>;
  readonly outbox: OutboxRecord[];
};

export function createFakeStore(): FakeOfflineStore {
  const entities = new Map<string, StoredEntityRecord>();
  const outbox: OutboxRecord[] = [];
  let seq = 0;

  return {
    entities,
    outbox,
    async getEntity<TPayload = unknown>(entityType: string, entityPublicId: string) {
      return (
        (entities.get(`${entityType}:${entityPublicId}`) as StoredEntityRecord<TPayload>) ?? null
      );
    },
    async putEntity(record) {
      entities.set(`${record.entityType}:${record.entityPublicId}`, record);
    },
    async deleteEntity(entityType, entityPublicId) {
      entities.delete(`${entityType}:${entityPublicId}`);
    },
    async listEntities<TPayload = unknown>(entityType: string) {
      const out: StoredEntityRecord<TPayload>[] = [];
      for (const rec of entities.values()) {
        if (rec.entityType === entityType) {
          out.push(rec as StoredEntityRecord<TPayload>);
        }
      }
      return out;
    },
    async writeEntityAndEnqueue(entityRecord, op: EnqueueOperationInput) {
      seq += 1;
      entities.set(`${entityRecord.entityType}:${entityRecord.entityPublicId}`, entityRecord);
      const storedOp: OutboxRecord = {
        operationId: op.operationId,
        deviceId: "dev-1",
        sequence: seq,
        entityType: op.entityType,
        entityPublicId: op.entityPublicId,
        operationType: op.operationType,
        ...(op.baseRevision !== undefined ? { baseRevision: op.baseRevision } : {}),
        payload: op.payload,
        createdAt: op.createdAt,
        status: op.status ?? "pending",
        retryCount: op.retryCount ?? 0,
      };
      outbox.push(storedOp);
      return {
        entity: entityRecord,
        operation: storedOp,
        sequence: seq,
      } as never;
    },
  };
}
