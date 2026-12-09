import unittest, fitz
from export_signals_pdf import render
class ExportTest(unittest.TestCase):
    def test_literal_and_cyrillic(self):
        data=render({"headers":["Название сигнала","Количество"],"rows":[["Датчик <тест> & 01",2]]})
        with fitz.open("pdf",data) as pdf:
            text="".join(p.get_text() for p in pdf)
            self.assertIn("Экспорт сигналов устройств",text)
            self.assertIn("Датчик <тест> & 01",text)
            self.assertIn("Количество",text)
            self.assertIn("2",text)
            self.assertGreater(pdf[0].rect.width,pdf[0].rect.height)
    def test_multiple_pages(self):
        rows=[[f"Сигнал {i:04d}",i] for i in range(150)]
        with fitz.open("pdf",render({"headers":["Название","Количество"],"rows":rows})) as pdf:
            self.assertGreater(len(pdf),1)
            text="".join(p.get_text() for p in pdf)
            for i in range(150): self.assertIn(f"Сигнал {i:04d}",text)
    def test_empty(self):
        with fitz.open("pdf",render({"headers":["Название"],"rows":[]})) as pdf:
            self.assertIn("Название",pdf[0].get_text())
    def test_invalid(self):
        with self.assertRaises(ValueError): render({"headers":["Название"],"rows":[["one","two"]]})
if __name__=="__main__": unittest.main()
