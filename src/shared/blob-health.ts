export type BlobStorageFaultKind =
  | 'pack-missing'
  | 'pack-unreadable'
  | 'pack-size'
  | 'pack-header'
  | 'record-header'
  | 'payload-hash'
  | 'pack-layout'
  | 'pack-io'
  | 'block-marker'

export type BlobStorageFaultOperation =
  | 'read'
  | 'write'
  | 'scan'
  | 'verify'
  | 'clean'
  | 'import'
  | 'startup'

export type BlobStorageFault = {
  kind: BlobStorageFaultKind
  message: string
  detected_at: number
  operation: BlobStorageFaultOperation
  pack_id: string | null
  blob_id: string | null
  purpose: string | null
  path: string | null
  cause: string | null
  incident_id: number | null
}

export type BlobIntegrityIncidentKind =
  | 'pack-header'
  | 'record-header'
  | 'payload-hash'
  | 'loose-hash'

export type BlobIntegrityIncident = {
  id: number
  detected_at: number
  resolved_at: number | null
  kind: BlobIntegrityIncidentKind
  source: BlobStorageFaultOperation
  pack_id: string | null
  blob_id: string | null
  purpose: string | null
  path: string | null
  message: string
  detail: string | null
}

export type BlobStorageStatus = {
  blocked: boolean
  fault: BlobStorageFault | null
  active_pack_incidents: number
  recent_integrity_incidents: BlobIntegrityIncident[]
  persistence_error: string | null
}

export type GetStatusPayload = {
  skip_blocked?: boolean
}

export type BlobStorageBlockedResponse = {
  code: 'blob_storage_blocked'
  message: string
  fault: BlobStorageFault
}
