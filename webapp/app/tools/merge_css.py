import io
base = 'styles.css'
extra = 'features.css'
s = io.open(base, encoding='utf-8').read()
css = io.open(extra, encoding='utf-8').read()
if '本轮界面改造：首页工具入口' in s:
    print('already merged')
else:
    marker = '@media print {'
    idx = s.find(marker)
    assert idx > 0, 'marker not found'
    s = s[:idx] + '\n' + css + '\n' + s[idx:]
    io.open(base, 'w', encoding='utf-8').write(s)
    print('merged at', idx)
