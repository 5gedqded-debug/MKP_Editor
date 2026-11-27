import sys, json, os
from playwright.sync_api import sync_playwright
W='/home/claude/mkp-editor/app/src/main/assets/www/index.html'
U='/mnt/user-data/uploads/'
errs=[]
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(viewport={'width':390,'height':800}, accept_downloads=True)
    pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m: errs.append(m.text) if m.type=='error' else None)
    pg.goto('file://'+W)
    pg.click('[data-tab=project]')
    pg.set_input_files('#fin',[U+'script.mkh',U+'script.mkp'])
    pg.wait_for_selector('#feed .row',timeout=30000)
    print('loaded:',pg.inner_text('#projInfo'),'|',pg.inner_text('#stat'))
    pg.screenshot(path='/tmp/s1_feed.png')
    # search exact
    pg.fill('#q','お世話になる'); pg.wait_for_timeout(600)
    print('exact search:',pg.inner_text('#stat'), '| first id:',pg.inner_text('#feed .row .id'))
    # loose search: fullwidth/halfwidth + katakana
    pg.click('#panelBtn'); pg.click('[data-mode=loose]'); pg.fill('#q','ヨロシク'); pg.wait_for_timeout(600)
    print('loose  ヨロシク:',pg.inner_text('#stat'))
    pg.click('[data-mode=exact]'); pg.wait_for_timeout(500)
    print('exact  ヨロシク:',pg.inner_text('#stat'))
    # replace on a single line
    pg.click('[data-mode=exact]'); pg.fill('#q','僕'); pg.wait_for_timeout(700)
    print('exact 僕:',pg.inner_text('#stat'))
    pg.click('#repToggle'); pg.fill('#rep','ボク'); pg.wait_for_timeout(500)
    print('preview after:',pg.inner_text('#feed .after'))
    pg.screenshot(path='/tmp/s2_replace.png')
    first=pg.inner_text('#feed .row .id')
    pg.click('#feed .row .rbtn'); pg.wait_for_timeout(300)
    print('after single replace:',pg.inner_text('#stat'))
    # replace all
    pg.click('#repAll'); pg.wait_for_selector('#modal .primary'); print('modal:',pg.inner_text('#modal h3'))
    pg.click('#modal .primary'); pg.wait_for_timeout(500)
    print('after replace all:',pg.inner_text('#stat'),'|',pg.inner_text('#projInfo'))
    # undo all
    pg.click('#undoBtn'); pg.wait_for_timeout(400); print('after undo:',pg.inner_text('#stat'))
    # open editor on a text row (multi-line page) and edit
    pg.fill('#q','みんなの反応が海外'); pg.wait_for_timeout(500)
    pg.click('#feed .row'); pg.wait_for_selector('#shText',state='visible')
    print('editor id:',pg.inner_text('#shId'),'| text:',repr(pg.input_value('#shText')))
    pg.fill('#shText','みんなの反応が海外とは違うから、\nもしかしたら\nそのせいかも。'); pg.screenshot(path='/tmp/s3_editor.png')
    pg.click('#shSave'); pg.wait_for_timeout(500)
    pg.fill('#q',''); pg.wait_for_timeout(400)
    pg.click('#panelBtn') if False else None
    pg.fill('#goto','al_01:36'); pg.click('#gotoBtn'); pg.wait_for_timeout(500)
    print('goto rows:',[r for r in pg.eval_on_selector_all('#feed .row .txt','e=>e.slice(0,6).map(x=>x.textContent)')])
    # names
    pg.click('[data-tab=names]'); pg.wait_for_timeout(300); print('names rows:',pg.locator('.nrow').count(),'| first:',pg.inner_text('.nrow').replace('\n',' '))
    pg.screenshot(path='/tmp/s4_names.png')
    pg.click('.nrow >> nth=1'); pg.fill('#newName','Yuri'); pg.click('#modal .primary'); pg.wait_for_timeout(600)
    print('rename toast:',pg.inner_text('#toastTxt'))
    # choices
    pg.click('[data-tab=choices]'); pg.wait_for_timeout(300); print('choices cards:',pg.locator('#choices .card').count())
    pg.screenshot(path='/tmp/s5_choices.png',full_page=False)
    inp=pg.locator('[data-act=opt]').first; inp.fill('Help with homework'); inp.dispatch_event('change'); pg.wait_for_timeout(200)
    t=pg.locator('[data-act=next]').first; t.fill('al_13'); t.dispatch_event('change'); pg.wait_for_timeout(200)
    print('choice toast:',pg.inner_text('#toastTxt'))
    # save -> download both and verify
    pg.click('[data-tab=project]'); pg.wait_for_timeout(200)
    dls=[]; pg.on('download',lambda d:dls.append(d))
    pg.click('#saveBtn'); pg.wait_for_timeout(3000)
    for d in dls: d.save_as('/tmp/out_'+d.suggested_filename)
    print('downloads:',[d.suggested_filename for d in dls],'|',pg.inner_text('#toastTxt'))
    pg.screenshot(path='/tmp/s6_project.png')
    b.close()
print('JS ERRORS:',errs)
