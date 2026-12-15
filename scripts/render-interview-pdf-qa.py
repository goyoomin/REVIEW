"""Run with PyMuPDF installed in the validation environment, never the app runtime."""
import json
from pathlib import Path
import re
import fitz
import sys

root = Path(sys.argv[1] if len(sys.argv) > 1 else 'artifacts/pdf-qa')
manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
normalize = lambda value: re.sub(r'\s+', '', value)
results = []
for item in manifest:
    document = fitz.open(root / (item['name'] + '.pdf'))
    # Remove only surplus generated previews from earlier runs of this case.
    for old in root.glob(item['name'] + '-page-*.png'):
        match = re.fullmatch(re.escape(item['name']) + r'-page-(\d+)\.png', old.name)
        if match and int(match[1]) > len(document) and old.parent.resolve() == root.resolve() and not old.is_symlink():
            old.unlink()
    text = ''
    page_details = []
    for index, page in enumerate(document):
        assert abs(page.rect.width - 595.28) < 1 and abs(page.rect.height - 841.89) < 1
        page_text = page.get_text()
        # Footer codes/page numbers must not interrupt paragraphs split over pages.
        body_text = page.get_text(clip=fitz.Rect(0, 60, page.rect.width, page.rect.height - 62))
        text += re.sub(r'[^\n]*· 계속\n', '', body_text)
        assert '\ufffd' not in page_text, (item['name'], index, 'replacement glyph')
        assert f'{index + 1} / {len(document)}' in page_text, (item['name'], index, 'footer')
        body_blocks = [b for b in page.get_text('blocks') if b[1] >= 60 and b[1] < page.rect.height - 62]
        assert body_blocks and len(normalize(body_text)) > 12, (item['name'], index, 'empty page')
        if item['name'] != 'huge-question-feedback' and re.search(r'질문 \d+\s*·\s*질문 점수', body_text):
            assert '실제 답변' in body_text, (item['name'], index, 'orphan question heading')
        page_details.append({'page': index + 1, 'body_bottom': round(max((b[3] for b in body_blocks), default=0), 1), 'text_characters': len(page_text)})
        spans = []
        for block in page.get_text('dict')['blocks']:
            for line in block.get('lines', []):
                for span in line['spans']:
                    left, top, right, bottom = span['bbox']
                    assert left >= 56.5 and right <= page.rect.width - 56.5, (item['name'], index, span['text'], 'horizontal clipping')
                    assert top >= 24 and bottom <= page.rect.height - 20, (item['name'], index, span['text'], 'vertical clipping')
                    assert '\x00' not in span['text'], (item['name'], index, 'missing glyph')
                    if 60 <= top < page.rect.height - 47:
                        assert top >= 65 and bottom <= page.rect.height - 61, (item['name'], index, span['text'], 'body/footer boundary')
                        if span['text'].strip(): spans.append(span)
        # Bounding-box intersections detect text collisions, including text in cards.
        for position, first in enumerate(spans):
            for second in spans[position + 1:]:
                overlap = fitz.Rect(first['bbox']) & fitz.Rect(second['bbox'])
                assert overlap.is_empty or overlap.width < 0.5 or overlap.height < 0.5, (item['name'], index, first['text'], second['text'], 'text overlap')
        page.get_pixmap(matrix=fitz.Matrix(1.4, 1.4), alpha=False).save(root / f"{item['name']}-page-{index + 1:02}.png")
    for expected in item['expected']:
        assert normalize(expected) in normalize(text), (item['name'], expected[-100:], 'missing stored text')
    assert 'AI면접분석보고서' in normalize(text)
    if item.get('sourceName'):
        assert normalize(text).count(normalize(item['sourceName'])) == 1, (item['name'], 'repeated filename')
    if item['name'] == 'duplicated':
        assert normalize(text).count(normalize('문제 해결의 근거가 드러납니다.')) == 1, 'copied evaluation/strength rendered twice'
    if item['name'] == 'array-aliases':
        for marker in ['ALIAS-STRENGTH-1', 'ALIAS-STRENGTH-2'] + [f'ALIAS-IMPROVEMENT-{i}' for i in range(1, 6)]:
            assert normalize(text).count(marker) == 1, (item['name'], marker, 'joined alias repeated')
    if item['name'] == 'long':
        assert len(document) > 5
        assert 'QUESTION-END-5' in text and 'ANSWER-END-5' in text
        assert '실제 답변 · 계속' in ''.join(page.get_text() for page in document)
    if item['name'] == 'quoted-evidence':
        assert text.count('QUOTE-REASON-KEPT') == 1
        assert text.count('GUIDE-A') == 1 and text.count('GUIDE-B') == 1
    if item['name'] == 'many-questions':
        for number in range(1, 10):
            positions = [text.index(f'{kind}-{number}') for kind in ['MANY-QUESTION', 'MANY-ANSWER', 'MANY-EVALUATION', 'MANY-IMPROVEMENT']]
            assert positions == sorted(positions), (item['name'], number, 'question association')
    if item['name'] == 'complete':
        assert '다음 면접 연습 가이드' in document[-1].get_text()
        assert '추가 질문 평가' in document[-1].get_text(), 'short guide unnecessarily isolated'
        repeat = fitz.open(root / 'repeat-complete.pdf')
        assert len(document) == len(repeat)
        for original, repeated in zip(document, repeat):
            assert original.get_text('dict') == repeated.get_text('dict'), 'unstable text layout'
            assert original.get_pixmap().samples == repeated.get_pixmap().samples, 'unstable rendered output'
        repeat.close()
    results.append({'name': item['name'], 'pages': len(document), 'bytes': item['bytes'], 'all_text_found': True, 'bounds_ok': True, 'page_details': page_details})
    document.close()
(root / 'render-audit.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(results, ensure_ascii=False, indent=2))

from PIL import Image, ImageDraw
contacts = []
for item in results:
    for old in root.glob('contact-' + item['name'] + '-*.png'):
        match = re.fullmatch('contact-' + re.escape(item['name']) + r'-(\d+)\.png', old.name)
        if match and int(match[1]) > item['pages'] and old.parent.resolve() == root.resolve() and not old.is_symlink():
            old.unlink()
    for start in range(1, item['pages'] + 1, 4):
        pages = list(range(start, min(start + 4, item['pages'] + 1)))
        sheet = Image.new('RGB', (1688, 2436), '#dce5df')
        draw = ImageDraw.Draw(sheet)
        for position, page_number in enumerate(pages):
            image = Image.open(root / f"{item['name']}-page-{page_number:02}.png")
            x, y = 10 + (position % 2) * 844, 30 + (position // 2) * 1218
            draw.text((x, y - 18), f"{item['name']} / page {page_number}", fill='black')
            sheet.paste(image, (x, y))
        filename = f"contact-{item['name']}-{start:02}.png"
        sheet.save(root / filename)
        contacts.append(filename)
(root / 'contacts.json').write_text(json.dumps(contacts), encoding='utf-8')
