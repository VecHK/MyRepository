import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import App from './web/App'
import ServerGate from './web/ServerGate'

// const VConsole = require('vconsole')
//   window.vConsole = new VConsole()

const mount_el = document.getElementById('root')
if (mount_el === null) {
  alert('没有找到#root元素！')
} else {
  ReactDOM.createRoot(mount_el).render(<ServerGate><App /></ServerGate>)
}

// ReactDOM.render(<App />, )

// import('./App').then(AppLoaded => {
//   import('react-dom/client').then((ReactDOMLoaded) => {
//     const ReactDOM = ReactDOMLoaded.default as any
//     const App = AppLoaded.default as any
//     const mount_el = document.getElementById('root')
//     if (mount_el === null) {
//       alert('没有找到#root元素！')
//     } else {
//       ReactDOM.createRoot(mount_el).render(<App />)
//     }
//   })
// })
