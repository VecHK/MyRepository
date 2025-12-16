import Immutable from 'immutable'
import { LinkedList, dropNode, linkedList, linkedListIndexOf } from '../src/server/utils/linked-list'
import { timeout } from 'vait'

const __arr_length = 10_000_000
const arr: number[] = []
for (let i = 0; i < __arr_length; ++i) arr.push(i)

console.log('array length:', arr.length)

function moveToLastMyImmutable<T>(list: T[], val: T) {
  for (let i = 0; i < list.length; ++i) {
    if (val === list[i]) {
      return [
        ...list.slice(0, i),
        ...list.slice(i + 1, list.length),
        val
      ]
    }
  }
}
function moveToLastImmutable<T>(list: Immutable.List<T>, val: T) {
  const idx = list.indexOf(val)
  return list.delete(idx).push(val)
}
function moveToLastMutable<T>(list: T[], val: T) {
  for (let i = 0; i < list.length; ++i) {
    if (val === list[i]) {
      list.splice(i, 1)
      list.push(val)
      return list
    }
  }
}

// console.log(moveToLastMyImmutable([1,2,3,4,5], 3))
// console.log(moveToLastImmutable(Immutable.List([1,2,3,4,5]), 3).toArray())
// console.log(moveToLastMutable([1,2,3,4,5], 3))

// const list = Immutable.List(arr)
const linkedlist = linkedList(arr)

// setTimeout(() => {
//   console.time('immutable.js的不可变性操作')
//   const val = moveToLastImmutable(list, __arr_length / 2)
//   console.timeEnd('immutable.js的不可变性操作')
// }, 0)

// setTimeout(() => {
//   console.time('原生的不可变性操作')
//   const val = moveToLastMyImmutable(arr, __arr_length / 2)
//   console.timeEnd('原生的不可变性操作')
// }, 1000)

await timeout(3000)

console.time('直接修改数组本身')
for (let i = 0; i < 20; ++i) {
  await timeout(10)
  moveToLastMutable(arr, 5_000_000)
}
console.timeEnd('直接修改数组本身')
setTimeout(() => {
}, 0)

// console.time('使用双向链表（非不可变性）')
// for (let i = 0; i < 20; ++i) {
//   await timeout(10)
//   dropNode(linkedlist, 5_000_000)
// }
// console.timeEnd('使用双向链表（非不可变性）')
// setTimeout(() => {
// }, 1000)

// function linkInsert(child, index, value) {
//     // let child
//     for (let i = 0; i < index; ++i) {
//        child = child.next
//     }

//     new_child = { value, next: child.next }
//     child.next = new_child
// }


// let first_child = { val: undefined, next: undefined }
// let child = first_child
// for (const item of arr) {
//     child.value = item
//     const new_child = { val: undefined, next: undefined }
//     child.next = new_child
//     child = new_child
// }

function myInsert(list, index, value) {
  return [
      ...list.slice(0, index),
      value,
      ...list.slice(index, list.length)
  ]
}

// console.time('linkInsert')
// linkInsert(first_child, __arr_length / 2, '233')
// console.timeEnd('linkInsert')

// console.time('Unit32')
// myInsert(u, __arr_length / 2, '233')
// console.timeEnd('Unit32')
