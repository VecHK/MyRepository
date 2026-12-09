// eslint-disable-next-line @typescript-eslint/no-var-requires
const assert = require('power-assert')
import { appendNode, dropNode, linkedList, linkedListFindIndex, linkedListIndexOf, linkedListIsEmpty, linkedNode } from '../src/server/utils/linked-list'

test('linkedlist', () => {
  const arr = 'abcdefg'.split('')

  const linked_list = linkedList(arr)

  expect(linked_list.first?.value).toBe('a')
  expect(linked_list.last?.value).toBe('g')
  expect(linked_list.size).toBe(arr.length)

  {
    const linked_list = linkedList([])
    assert( linked_list.first === null )
    assert( linked_list.last === null )
    assert( linked_list.size === 0 )
  }
  {
    const linked_list = linkedList([1])
    expect(linked_list.first).not.toBe(null)
    expect(linked_list.last).not.toBe(null)

    expect(linked_list.first?.value).toBe(1)
    expect(linked_list.last?.value).toBe(1)

    expect(linked_list.size).toBe(1)
  }
  {
    const linked_list = linkedList([1, 2])
    expect(linked_list.first).not.toBe(null)
    expect(linked_list.last).not.toBe(null)

    expect(linked_list.first?.value).toBe(1)
    expect(linked_list.last?.value).toBe(2)

    expect(linked_list.size).toBe(2)
  }
})

test('linkedListIsEmpty', () => {
  assert( true === linkedListIsEmpty(linkedList([])) )
  assert( false === linkedListIsEmpty(linkedList([233])) )
})

test('linkedListIndexOf', () => {
  const arr = 'abcdefg'.split('')
  const list = linkedList(arr)

  expect( linkedListIndexOf(list, 'NOTFOUND') ).toBe(-1)

  expect( linkedListIndexOf(linkedList([]), 'wasfas') ).toBe(-1)

  for (let i = 0; i < arr.length; ++i) {
    // console.log(linkedListIndexOf(list, arr[i]))
    expect( linkedListIndexOf(list, arr[i]) ).toBe(i)
  }
})

test('linkListFindIndex', () => {
  const arr = 'abcdefg'.split('')
  const list = linkedList(arr)

  assert(
    -1 === linkedListFindIndex(linkedList([]), () => true)
  )

  assert(
    -1 === linkedListFindIndex(list, () => {
      return false
    })
  )

  assert(
    0 === linkedListFindIndex(list, () => {
      return true
    })
  )

  assert(
    arr.indexOf('d') === linkedListFindIndex(list, (node) => {
      return node.value === 'd'
    })
  )

  {
    let revoke_count = 0
    linkedListFindIndex(list, () => {
      revoke_count += 1
      return false
    })
    assert( revoke_count === arr.length )
  }

  {
    let revoke_count = 0
    linkedListFindIndex(list, () => {
      revoke_count += 1
      return true
    })
    assert( revoke_count === 1 )
  }

  {
    let revoke_count = 0
    linkedListFindIndex(list, (node) => {
      revoke_count += 1
      return node.value === 'd'
    })
    assert( revoke_count === (arr.indexOf('d') + 1) )
  }

  {
    let str = ''
    linkedListFindIndex(list, (node) => {
      str = str + node.value
      return false
    })
    expect( str ).toBe( arr.join('') )
  }
})

test('toArray', () => {
  const arr = 'abcdefg'.split('')
  const list = linkedList(arr)
  const list_arr = [...list]
  for (let i = 0; i < arr.length; ++i) {
    expect(list_arr[i]).toBe(arr[i])
  }
  expect( [...list].join('') ).toBe( arr.join('') )

  expect( [...linkedList([1])] ).toEqual([1])
  expect( [...linkedList([1, 2])] ).toEqual([1, 2])

  expect( [...linkedList([])].length ).toBe(0)
})

test('dropNode', () => {
  const str = 'abcdefg'
  const arr = str.split('')
  for (let i = 0; i < arr.length; ++i) {
    const list = linkedList(arr)
    const ch = arr[i]
    dropNode(list, ch)
    expect(list.size).toBe(str.length - 1)
    expect([...list].join('')).toBe(str.replace(ch, ''))
  }

  {
    const list = linkedList(arr)
    for (let remain_size = list.size; list.size !== 0; --remain_size) {
      expect( list.size ).toBe(remain_size)
      dropNode(list, list.first?.value)
      expect( list.size ).toBe(remain_size - 1)
    }
  }

  {
    const list = linkedList(arr)
    assert( -1 === dropNode(list, 'unknown') )
    expect(list.size).toBe(arr.length)
    expect([...list]).toStrictEqual(arr)
  }

  {
    const list = linkedList([])
    assert( -1 === dropNode(list, 'hehe') )
    expect(list.size).toBe(0)
    expect(list.first).toBe(null)
    expect(list.last).toBe(null)
  }
  {
    const list = linkedList([1])
    assert( 0 === dropNode(list, 1) )
    expect(list.size).toBe(0)
    expect(list.first).toBe(null)
    expect(list.last).toBe(null)
  }
})

test('appendNode', () => {
  const str = 'abcdefg'
  const arr = str.split('')
  const list = linkedList<string>([])
  for (let i = 0; i < arr.length; ++i) {
    appendNode(list, linkedNode(null, null, arr[i]))
    expect( list.size ).toBe( i + 1 )
    expect( [...list].join('') ).toBe( str.slice(0, i + 1) )
  }
  expect( [...list].join('') ).toBe( str )
})
