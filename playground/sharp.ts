import {generateThumb} from './src/server/utils/generate-image'
import path from 'path'

const { dirname } = import.meta

await generateThumb({
  source_image_path: path.join(dirname, './test1.webp'),
  thumb_image_path: path.join(dirname, './test1_80.avif'),
})

await generateThumb({
  source_image_path: path.join(dirname, './test2.webp'),
  thumb_image_path: path.join(dirname, './test2_80.avif'),
})
