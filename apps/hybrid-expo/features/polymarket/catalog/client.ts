import { createPublicClient, ProtocolVersion } from '@polymarket/client';

export const client = createPublicClient();

// Catalog and history can include both generations, regardless of the SDK default.
export const protocolVersions = () => [ProtocolVersion.V1, ProtocolVersion.V2];
