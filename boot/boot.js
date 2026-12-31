async function connect() {
  const theme = await magpie.ready
  let service = magpie.service
  if (!service) {
    const options = await magpie.options.get()
    const port = Number(options?.port ?? 34671)
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error('port')
    service = `http://127.0.0.1:${port}/`
  }
  location.replace(service + (theme.dark ? '#dark' : '#light'))
}

connect().catch(() => {
  document.querySelector('#status').textContent = '无法打开实时并发，请检查插件是否已启用。'
  const button = document.querySelector('button')
  button.hidden = false
  button.onclick = () => location.reload()
})
