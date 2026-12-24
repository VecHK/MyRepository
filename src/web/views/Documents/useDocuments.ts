import { useCallback, useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import type { ItemID } from '../../../shared/item'
import { requestAction } from '../../api/action'
import { useChanges } from '../../api/item-store'
import { indexTree } from './tree'

export function useDocuments() {
  const { data, error, mutate } = useSWR('document-tree', () => requestAction('getDocumentTree'))
  const tree = useMemo(() => data && indexTree(data), [data])
  const [location, setLocation] = useState<{ id: ItemID } | null>(null)
  const reveal = useCallback((id: ItemID) => setLocation({ id }), [])

  const revision = useChanges('tree')
  useEffect(() => {
    if (revision) void mutate()
  }, [mutate, revision])

  return { tree, error, reload: mutate, reveal, location }
}
