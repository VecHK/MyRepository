import { createContext, useContext } from 'react'

import type { LibraryTagInfo } from './useLibraryTagInfo'

export const LibraryTagContext = createContext<LibraryTagInfo | null>(null)

export function useLibraryTagInfo(): LibraryTagInfo | null {
  return useContext(LibraryTagContext)
}
