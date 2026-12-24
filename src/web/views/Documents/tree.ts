import type { DocumentNode, DocumentTree, ItemID } from '../../../shared/item'

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function indexTree(tree: DocumentTree) {
  const nodes = new Map<ItemID, DocumentNode>()
  const children = new Map<ItemID, DocumentNode[]>()
  for (const node of tree.nodes) {
    nodes.set(node.id, node)
    const siblings = children.get(node.parent_id) ?? []
    siblings.push(node)
    children.set(node.parent_id, siblings)
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => {
      if (a.role !== b.role) return a.role === 'dir' ? -1 : 1
      return collator.compare(a.title, b.title) || a.id - b.id
    })
  }

  function path(id: ItemID) {
    const result: DocumentNode[] = []
    let node = nodes.get(id)
    while (node) {
      result.push(node)
      node = nodes.get(node.parent_id)
    }
    return result.reverse()
  }

  function canMove(id: ItemID, parent_id: ItemID) {
    const node = nodes.get(id)
    return node !== undefined && node.parent_id !== parent_id &&
      (parent_id === tree.root_id || nodes.get(parent_id)?.role === 'dir') &&
      !path(parent_id).some(parent => parent.id === id)
  }

  return { root_id: tree.root_id, nodes, children, path, canMove }
}

export type TreeIndex = ReturnType<typeof indexTree>
