import { useCallback, useEffect, useState } from 'react'

import { parseRawItem, parseRawItems } from 'server/core/Item'
import type { ItemID, Item_raw } from 'server/core/Item'
import { requestAction } from 'web/api/action'
import {
  getListingPreference,
  type ListingData,
} from '../ListingBar/listing-data'
import {
  REPOSITORY_TAB_TAG_NAME,
  getNextRepositoryTabIndex,
  parseRepositoryTab,
  serializeTabListing,
  sortRepositoryTabs,
  type RepositoryTab,
} from './tab-data'

export function useRepositoryTabs() {
  const [tabs, setTabs] = useState<RepositoryTab[]>([])
  const [loading, setLoading] = useState(true)

  const createTab = useCallback(async (
    name: string,
    listing: ListingData,
    index: number,
  ): Promise<RepositoryTab> => {
    const tag = await requestAction(
      'getTagIfNoexistsWillCreateIt',
      REPOSITORY_TAB_TAG_NAME,
    )
    const raw_item = await requestAction('addItem', {
      title: name,
      tags: [tag.id],
      attributes: {
        listing: serializeTabListing(listing),
        index,
      },
      cover: null,
      original: null,
      cover_width: 0,
      cover_height: 0,
      parent: null,
      release_date: null,
    })
    return parseRepositoryTab(
      parseRawItem(raw_item as any as Item_raw)
    )
  }, [])

  const loadTabs = useCallback(async () => {
    setLoading(true)
    try {
      const tag = await requestAction('getTagByName', REPOSITORY_TAB_TAG_NAME)
      if (tag === null) {
        const default_tab = await createTab(
          '默认',
          getListingPreference(),
          0,
        )
        setTabs([default_tab])
        return
      }

      const raw_items = await requestAction('listingItemAdvanced', {
        after_id: undefined,
        filter_groups: [{
          invert: false,
          logic: 'and',
          rules: [{
            name: 'has_tag',
            input: tag.id,
            logic: 'and',
            invert: false,
          }],
        }],
        sort_by: 'id',
        desc: false,
        limit: 1000,
      })
      const items = parseRawItems(raw_items as any as Item_raw[])
      let loaded_tabs = sortRepositoryTabs(items.map(parseRepositoryTab))

      if (loaded_tabs.length === 0) {
        const default_tab = await createTab(
          '默认',
          getListingPreference(),
          0,
        )
        loaded_tabs = [default_tab]
      }

      setTabs(loaded_tabs)
    } catch (error) {
      console.warn('加载标签页失败', error)
      setTabs([])
    } finally {
      setLoading(false)
    }
  }, [createTab])

  useEffect(() => {
    loadTabs()
  }, [loadTabs])

  const addTab = useCallback(async (
    name: string,
    listing: ListingData,
  ): Promise<RepositoryTab> => {
    const tab = await createTab(
      name,
      listing,
      getNextRepositoryTabIndex(tabs),
    )
    setTabs(prev => sortRepositoryTabs([...prev, tab]))
    return tab
  }, [createTab, tabs])

  const updateTabListing = useCallback(async (
    tab: RepositoryTab,
    listing: ListingData,
  ) => {
    const attributes = {
      ...tab.attributes,
      listing: serializeTabListing(listing),
    }
    await requestAction('updateItem', {
      id: tab.id,
      data: { attributes },
    })
    setTabs(prev => prev.map(item => (
      item.id === tab.id
        ? { ...item, attributes, listing }
        : item
    )))
  }, [])

  const deleteTab = useCallback(async (
    tab_id: ItemID,
    fallback_listing: ListingData,
  ): Promise<RepositoryTab[]> => {
    await requestAction('deleteItem', tab_id)

    let remaining = tabs.filter(tab => tab.id !== tab_id)
    if (remaining.length === 0) {
      const default_tab = await createTab('默认', fallback_listing, 0)
      remaining = [default_tab]
    }
    remaining = sortRepositoryTabs(remaining)
    setTabs(remaining)
    return remaining
  }, [createTab, tabs])

  return {
    tabs,
    loading,
    addTab,
    updateTabListing,
    deleteTab,
  }
}
