import { execSync } from 'node:child_process'

const PORT = 8787

function cleanPort() {
  if (process.platform === 'win32') {
    try {
      const psCmd = `Get-NetTCPConnection -LocalPort ${PORT} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }`
      execSync(`powershell -NoProfile -Command "${psCmd}"`, { stdio: 'ignore' })
    } catch {}
  } else {
    try {
      execSync(`lsof -ti :${PORT} | xargs kill -9 2>/dev/null`, { stdio: 'ignore' })
    } catch {}
  }
}

cleanPort()
