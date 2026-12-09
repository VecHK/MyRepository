import { construct, last, reduce } from 'ramda'
import ID, { Id } from '../core/ID'

export type EmptyLinkedNode = null

export type LinkedNode<V> = {
  prev: null | LinkedNode<V>
  next: null | LinkedNode<V>
  value: V
}

export type NullableLinkedNode<V> = EmptyLinkedNode | LinkedNode<V>

export type LinkedList<V> = {
  first: NullableLinkedNode<V>
  last: NullableLinkedNode<V>
  size: number
  [Symbol.iterator](): Iterator<V>
}

const b = []

const ac = b[Symbol.iterator]

export function linkedNode<V>(
  prev: null | LinkedNode<V>,
  next: null | LinkedNode<V>,
  value: V,
): LinkedNode<V> {
  return {
    prev, next, value
  }
}
const __done_iterator = Object.freeze({ done: true, value: undefined })

function constructLinkedList<V>(
  size: number, first: NullableLinkedNode<V>, last: NullableLinkedNode<V>
): LinkedList<V> {
  const wrapper = {
    size,
    first,
    last,

    [Symbol.iterator]() {
      if (wrapper.size === 0) {
        return { next: () => __done_iterator }
      } else if (wrapper.first === null) {
        return { next: () => __done_iterator }
      } else if (wrapper.last === null) {
        return { next: () => __done_iterator }
      } else {
        let current_node: NullableLinkedNode<V> = wrapper.first
        return {
          next() {
            if (current_node === null) {
              return __done_iterator
            } else {
              const value = current_node.value
              current_node = current_node.next
              return { done: false, value }
            }
          }
        }
      }
    }
  }
  return wrapper
}

export function linkedList<V>(list: V[]): LinkedList<V> {
  if (list.length === 0) {
    return constructLinkedList(0, null, null)
  } else {
    const first_node = linkedNode(null, null, list[0])
    let current_node = first_node
    for (let i = 1; i < list.length; ++i) {
      const new_node: LinkedNode<V> = {
        prev: current_node,
        next: null,
        value: list[i],
      }
      current_node.next = new_node
      current_node = new_node
    }
    return constructLinkedList(list.length, first_node, current_node)
  }
}

// export type NullableLinkedListItem<V> = EmptyLinkedNode | LinkedNode<V>

export function linkedListFindIndex<T>(
  list: LinkedList<T>,
  iterator: (value: LinkedNode<T>, index: number) => boolean
) {
  if (linkedListIsEmpty(list)) {
    return -1
  } else {
    let node = list.first
    for (let index = 0; node !== null; ++index) {
      const node_next = node.next
      if (iterator(node, index)) { return index }
      else { node = node_next }
    }
    return -1
  }
}

export function linkedListIndexOf<T>(list: LinkedList<T>, value: T) {
  return linkedListFindIndex(
    list,
    (node) => node.value === value
  )
}

export function linkedListForeach<T>(
  list: LinkedList<T>,
  iterator: (value: T, index: number) => void
): void {
  linkedListFindIndex(list, (node, index) => {
    iterator(node.value, index)
    return false
  })
}

// export function linkedListReduce<V>(
//   list: LinkedList<V>,
//   iterator: (prev_value: V, current_value: V, index: number) => V
// ): void
// export function linkedListReduce<V>(
//   list: LinkedList<V>,
//   iterator: (prev_value: V, current_value: V, index: number) => V,
//   init_value: V
// ): void
// export function linkedListReduce<U, V>(
//   list: LinkedList<V>,
//   iterator: (prev_value: U, current_value: V, index: number) => V,
//   init_value: U
// ): void
// export function linkedListReduce<V, U>(
//   list: LinkedList<V>,
//   iterator: (prev_value: V | U, current_value: V, index: number) => V,
//   init_value?: V | U
// ) {
//   // if (list.size === 0) {
//   //   throw RangeError('')
//   // }
//   let value = init_value === undefined || list.first?.value
//   let node = list.first
//   for (let index = 0; node !== null; ++index) {
//     // init_value
//     iterator
//     // if (iterator(node.value, index)) { return index }
//     // else { node = node.next }
//   }
// }

export function linkedListIsEmpty<T>(linkedlist: LinkedList<T>) {
  return linkedlist.size === 0
}

export function dropNode<V>(list: LinkedList<V>, find_val: V) {
  let node = list.first
  for (let index = 0; node !== null; ++index) {
    // const node_next = node.next
    if (node.value === find_val) {
      if (node.prev) {
        node.prev.next = node.next
      } else {
        list.first = node.next
      }

      if (node.next) {
        node.next.prev = node.prev
      } else {
        list.last = node.prev
      }

      node.prev = null
      node.next = null

      list.size -= 1

      return index
    } else {
      node = node.next
    }
    // if (iterator(node, index)) { return index }
    // else { node = node_next }
  }
  return -1
}

export function appendNode<T>(list: LinkedList<T>, node: LinkedNode<T>) {
  if (list.last) {
    list.last.next = node
    node.prev = list.last
    list.last = node
  } else {
    list.last = node
  }

  if (!list.first) {
    list.first = node
    node.prev = null
  }

  list.size += 1
}
