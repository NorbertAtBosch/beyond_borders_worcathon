/** Bundled photos first, then the live source. A live error propagates. */
export function createCompositePhotoService({ bundled, live }) {
  return {
    async lookup(name) {
      return (await bundled.lookup(name)) ?? (await live.lookup(name));
    },
    async landmarks(name) {
      return (await bundled.landmarks(name)) ?? [];
    },
    async readImage(key) {
      return (await bundled.readImage(key)) ?? (await live.readImage(key));
    },
  };
}
