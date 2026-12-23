import React, { Component, createContext, useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Signal } from 'vait'

// import BgImageUrl from 'src/assets/bg.png'
import { useFailureLayout } from './components/FailureLayout'

import './App.css'
import Frame from './Frame'
import { normalizeRouterBasename } from './app-routes'
import { useMenuChoiceFeedback } from './utils/menu-choice-feedback'
import AppDialogLayer from './components/AppDialog'
import TarDownloadLayer from './views/Library/shared/TarDownloadLayer'
import ItemChildrenWindowLayer from './views/Library/shared/ItemChildrenWindowLayer'

const err_sig = Signal<string>()

export const AppCriticalError = err_sig.trigger

// Listing anchors own their reload position; native restoration would race it.
if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
  window.history.scrollRestoration = 'manual'
}

const scroll_to_bottom_signal = Signal()

const contextValue = () => ({
  scroll_to_bottom_signal,
})

export const AppContext = createContext(contextValue())

export default function App() {
  const [ showFailure, , failure_layout ] = useFailureLayout(<AppInner />)
  useMenuChoiceFeedback()

  useEffect(() => {
    err_sig.receive(showFailure)
    return () => err_sig.cancelReceive(showFailure)
  }, [showFailure])

  useEffect(() => {
    const handler = () => {
      const is_bottom = (
        ((window.innerHeight + window.scrollY) + window.innerHeight) >=
        (document.body.offsetHeight)
      )
      // console.log('trigger', is_bottom, document.body.offsetHeight, window.innerHeight,  window.scrollY)
      if (is_bottom) {
        scroll_to_bottom_signal.trigger()
      }
    }
    window.addEventListener('scroll', handler)
    return () => window.removeEventListener('scroll', handler)
  }, [])

  return (
    <AppContext.Provider value={contextValue()}>
      {failure_layout}
    </AppContext.Provider>
  )
}

function AppInner() {
  return (
    <div className="app">
    {
      import.meta.env.VITE_BUILD_DESCRIPTION && import.meta.env.VITE_BUILD_DESCRIPTION.length && (
        <pre className="build-description">
          <code>{ import.meta.env.VITE_BUILD_DESCRIPTION }</code>
        </pre>
      )
    }

    <BrowserRouter
      basename={normalizeRouterBasename(import.meta.env.BASE_URL)}
    >
      <Routes>
        <Route path="*" element={<Frame />} />
      </Routes>
    </BrowserRouter>

    <TarDownloadLayer />
    <ItemChildrenWindowLayer />
    <AppDialogLayer />

    {/* <GalleryHome /> */}

    <style>{`
      .app {
        background-repeat: repeat;
      }
      .build-description {
        position: fixed;
        top: var(--safe-area-top);
        right: var(--safe-area-right);
        color: grey;
        font-size: 12px;
        padding: 0;
        margin: 0;
        line-height: 1em;
        max-width: calc(100vw - var(--safe-area-left) - var(--safe-area-right));
        word-break: break-all;
        display: inline-block;
        white-space: break-spaces;
      }
    `}</style>
  </div>
  )
}
