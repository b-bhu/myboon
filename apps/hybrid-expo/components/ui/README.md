# Shared UI examples

The gallery is development-only source. It has no app route and must not be imported by production components. To mount it in a local development harness, render `Gallery` from `components/ui/examples/Gallery.tsx` in a temporary development screen, then remove that harness import before production builds. Examples use synthetic local state and must not call providers or network services.

Follow-up components add a statically imported example and one registration to `examples/Gallery.tsx`.
