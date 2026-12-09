import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const storage_path = path.join(__dirname, './storage')

export default {
  http_port: 11782,
  storage_path,
  filepool_path: path.join(storage_path, './files')
}
