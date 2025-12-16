import fs from 'fs'

console.log(
  'loaded',
  JSON.parse(fs.readFileSync('./test.json')).length
)
setTimeout(() => {

}, 5000)
