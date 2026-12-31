import { z } from 'zod'
import {
  PACK_FILE_BYTES,
  PACK_THRESHOLD_OPTIONS_MIB,
  isPackThresholdMiB,
  type PackThresholdMiB,
} from '../../shared/blob-pack'
import type { V3Repository } from '../repo/repository'
import { getPackThresholdMiB, setPackThresholdMiB } from './preferences'

export function packActions(repo: V3Repository) {
  return {
    getPreferences() {
      return {
        blob_pack_threshold_mib: getPackThresholdMiB(repo.db),
        blob_pack_threshold_options_mib: [...PACK_THRESHOLD_OPTIONS_MIB],
        blob_pack_file_bytes: PACK_FILE_BYTES,
        blob_pack_purposes: [...repo.pack_config.purposes],
      }
    },
    setBlobPackThreshold(payload: { threshold_mib: PackThresholdMiB }) {
      const input = z.strictObject({
        threshold_mib: z.number().int(),
      }).parse(payload)
      if (!isPackThresholdMiB(input.threshold_mib)) {
        throw new Error('Pack 阈值只能是 16、32、64、128 或 256 MiB')
      }
      return {
        blob_pack_threshold_mib: setPackThresholdMiB(repo.db, input.threshold_mib),
      }
    },
  }
}
