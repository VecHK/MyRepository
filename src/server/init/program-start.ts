import { createConfig } from '../my-config'
// import pkg from '../../../package.json' assert { type: 'json' }
import { initRepositoryInstance } from './repository'
import { readJSON } from '../../server/utils/json'

const pkg:any = await readJSON('./package.json')

export default async function programStart() {
  console.log(`MyRepository ver${pkg.version}`)
  const config = createConfig()
  const repo = await initRepositoryInstance(config, false)
  return { repo, config }
}
