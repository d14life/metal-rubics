// three-mesh-bvh ships its worker classes as source only, with no types beside
// them. Matching the path tracer's own `BVHWorker` interface here keeps the
// call site typed instead of widening it to `any`.
declare module "three-mesh-bvh/src/workers/ParallelMeshBVHWorker.js" {
  import type { BufferGeometry } from "three"
  import type { MeshBVH, MeshBVHOptions } from "three-mesh-bvh"
  export class ParallelMeshBVHWorker {
    generate(geometry: BufferGeometry, options?: MeshBVHOptions): Promise<MeshBVH>
    dispose?(): void
  }
}
