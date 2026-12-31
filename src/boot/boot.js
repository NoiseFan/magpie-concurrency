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
  return service + (theme.dark ? '#dark' : '#light')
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
    const url = await Promise.race([
      servicePage(),
      deadline,
    ])
    location.replace(url)
  }
  catch {
    status.textContent = '无法连接本机并发监控，请重试。'
    button.hidden = false
  }
  finally {
    window.clearTimeout(timeout)
  }
}

document.querySelector('button').onclick = () => location.reload()
void connect()
