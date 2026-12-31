async function servicePage() {
  const theme = await magpie.ready
  let service = magpie.service
  if (!service) {
    const options = await magpie.options.get()
    const port = Number(options?.port ?? 34671)
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error('port')
    service = `http://127.0.0.1:${port}/`
  }
  const page = new URL(service, location.href)
  page.hash = theme.dark ? '#dark' : '#light'
  return page
}

async function connect() {
  const button = document.querySelector('button')
  button.hidden = true
  const status = document.querySelector('#status')
  status.textContent = '正在连接本机并发监控…'
  let timeout
  try {
    const deadline = new Promise((_, reject) => {
      timeout = window.setTimeout(() => reject(new Error('连接超时')), 5000)
    })
    const page = await Promise.race([
      servicePage(),
      deadline,
    ])
    // The Magpie bootstrap frame allows navigation to the service.
    location.replace(page.href)
  }
  catch {
    status.textContent = '无法连接本机并发监控。请确认插件已启用后重试。'
    button.hidden = false
  }
  finally {
    window.clearTimeout(timeout)
  }
}

document.querySelector('button').onclick = () => location.reload()
void connect()
