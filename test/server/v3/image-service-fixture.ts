import { create_local_sharp_image_service } from '../../../src/server/image-processing/local-service'

/** Real in-process Sharp implementation for tests that do not spawn the image worker. */
export function create_test_image_service() {
  return create_local_sharp_image_service()
}
