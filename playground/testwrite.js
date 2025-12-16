import fs from 'fs'

let list = []
for (let i = 1; i <= 1_000_000; ++i) {
  list.push({
    id: i,
    tags: [2, 4, 5, 2, 1, 5, 2, 4],
    attributes: [
      ['width', 1233],
      ['height', 4221]
    ],
    title: 'hallo!',
    cover: '3.avif',
    cover_width: 443,
    cover_height: 888,
    origin: 1
  })
}

fs.writeFileSync('./test.json', JSON.stringify(list))
