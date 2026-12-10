import unittest, fitz, zipfile, io, xml.etree.ElementTree as ET
from questionnaire_export import paragraphs, render_pdf, render_word
class TestQuestionnaire(unittest.TestCase):
    def test_format(self):
        devices=[{"device":{"posDesignation":"001","deviceType":"КИП","description":"<тест> &"},"kip":{"scale":"−40…+120 °C","note":False,"id":123}},{"device":{"equipmentCode":"002"},"zra":{"nominalDiameter":"DN 50","pressureRating":"PN 16","fittingsCount":0,"note":None}}]
        lines=paragraphs(devices)
        expected=["Устройство 1: 001","Описание: <тест> &","Шкала: −40…+120 °C","Примечание: false","Устройство 2: 002","Номинальный диаметр: DN 50","Номинальное давление: PN 16","Количество фитингов: 0"]
        with fitz.open("pdf",render_pdf(lines)) as doc: pdf="".join(p.get_text() for p in doc)
        with zipfile.ZipFile(io.BytesIO(render_word(lines))) as z:
            root=ET.fromstring(z.read("word/document.xml"))
            word="\n".join(t.text or "" for t in root.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t"))
        for value in expected:
            self.assertIn(value,pdf);self.assertIn(value,word)
        self.assertNotIn("id: 123",pdf);self.assertNotIn("id: 123",word)
    def test_pages(self):
        lines=paragraphs([{"device":{"equipmentCode":f"TEST-{i:04d}"}} for i in range(100)])
        with fitz.open("pdf",render_pdf(lines)) as doc:
            self.assertGreater(len(doc),1)
            text="".join(p.get_text() for p in doc)
            for i in range(100): self.assertIn(f"TEST-{i:04d}",text)
if __name__=="__main__": unittest.main()
