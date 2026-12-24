import { useCallback, useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import { isDocumentRole, type ItemID } from '../../../shared/item'
import { requestAction } from '../../api/action'
import { subscribe_item_deletions, subscribe_item_updates } from '../Library/shared/item-updates'
import { indexTree } from './tree'

export function useDocuments() {
  const { data, error, mutate } = useSWR('document-tree', () => requestAction('getDocumentTree'))
  const tree = useMemo(() => data && indexTree(data), [data])
  const [location, setLocation] = useState<{ id: ItemID } | null>(null)
  const reveal = useCallback((id: ItemID) => setLocation({ id }), [])

  useEffect(() => subscribe_item_updates(item => {
    if (isDocumentRole(item.role)) void mutate()
  }), [mutate])
  useEffect(() => subscribe_item_deletions(ids => {
    if (ids.some(id => tree?.nodes.has(id))) void mutate()
  }), [mutate, tree])

  return { tree, error, reload: mutate, reveal, location }
}
