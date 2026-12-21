// An array filter binds one parameter per value and Postgres stops at 65,535 of them.
export const ID_CHUNK_SIZE = 10_000;

export function chunksOf<T>(values: readonly T[], size = ID_CHUNK_SIZE): T[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, index) =>
    values.slice(index * size, (index + 1) * size),
  );
}
