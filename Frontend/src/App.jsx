import { BrowserRouter as NoxWhiteBoard , Routes , Route , Outlet } from "react-router-dom"
import Home from "./Pages/Home"

function App() {
  return (
    <NoxWhiteBoard>
      <Routes>
        <Route path="/" element={<Outlet />}>
          <Route index element={<Home />} />
        </Route>
      </Routes>
    </NoxWhiteBoard>
  )
}

export default App