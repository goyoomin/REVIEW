"""Inspect actual authenticated download bytes, not a mocked PDF response."""
import hashlib
import json
from pathlib import Path
import re
import fitz

root = Path('artifacts/pdf-qa/live-path')
report = json.loads((root / 'owned-report.json').read_text(encoding='utf-8'))
normalize = lambda s: re.sub(r'\s+', '', s)
profiles = []
for name in ['REVIEW_면접결과_2026-10-27_fb819d80.pdf', 'REVIEW_면접결과_2026-10-27_fb819d80 (1).pdf', 'actual-button-download.pdf']:
    source = root / name
    document = fitz.open(source)
    texts = []
    details = []
    prefix = 'actual' if name == 'actual-button-download.pdf' else 'original' if '(1)' not in name else 'previous-download'
    for number, page in enumerate(document, 1):
        texts.append(page.get_text(clip=fitz.Rect(0, 0, page.rect.width, page.rect.height - 45)))
        page.get_pixmap(matrix=fitz.Matrix(1.4, 1.4), alpha=False).save(root / f'{prefix}-page-{number}.png')
        blocks = [b for b in page.get_text('blocks') if b[1] < page.rect.height - 45]
        details.append({'page': number, 'body_bottom': round(max(b[3] for b in blocks), 1)})
        if prefix == 'actual':
            assert abs(page.rect.width - 595.28) < 1 and abs(page.rect.height - 841.89) < 1
            assert f'{number} / {len(document)}' in page.get_text()
            assert 'layout-v3' in page.get_text()
            assert '\ufffd' not in page.get_text()
            for block in page.get_text('dict')['blocks']:
                for line in block.get('lines', []):
                    for span in line['spans']:
                        x0, y0, x1, y1 = span['bbox']
                        assert x0 >= 46 and x1 <= page.rect.width - 46, span['text']
                        assert y0 >= 40 and y1 <= page.rect.height - 20, span['text']
    text = '\n'.join(texts)
    evaluation = report['questions'][0]['feedback'][0]
    profile = {'name': name, 'bytes': source.stat().st_size, 'sha256': hashlib.sha256(source.read_bytes()).hexdigest(), 'pages': len(document), 'creationDate': document.metadata.get('creationDate'), 'template': document.metadata.get('keywords'), 'filename_mentions': normalize(text).count(normalize(report['sourceName'])), 'evaluation_occurrences': normalize(text).count(normalize(evaluation)), 'page_details': details}
    if prefix == 'actual':
        expected = [report['summary'], *report['strengths'], *report['improvements'], *report['nextActions'], report['speech']['feedback'], report['nonverbal']['feedback']]
        for q in report['questions']:
            expected += [q['question'], q['answer'], *q['feedback'], *q['strengths'], *q['improvements'], *q['coaching']]
        for sentence in filter(None, expected):
            assert normalize(sentence) in normalize(text), 'Missing saved feedback'
        for score in ['72.6점', '57.1점', '84.4점', '91.8점', '71.9점', '72.1점', '297SPM', '4회']:
            assert score in normalize(text), score
        for metric in report['competencies']:
            if metric['score'] is not None:
                assert f"{metric['score']:g}점" in normalize(text), metric['label']
        assert profile['evaluation_occurrences'] == sum(evaluation in q['feedback'] for q in report['questions'])
        assert profile['filename_mentions'] == 1
        assert '잘한점' in normalize(texts[0]) and '개선할점' in normalize(texts[0])
        assert '질문2' in normalize(texts[-1]) and '다음면접연습가이드' in normalize(texts[-1])
        assert len(document) == 3
        assert profile['page_details'][-1]['body_bottom'] > 650
        profile['all_saved_feedback_preserved'] = True
        profile['score_mapping_verified'] = True
        profile['bounds_ok'] = True
    profiles.append(profile)
    document.close()
assert profiles[0]['sha256'] != profiles[-1]['sha256']
(root / 'actual-pdf-layout-audit.json').write_text(json.dumps(profiles, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(profiles, ensure_ascii=False, indent=2))
