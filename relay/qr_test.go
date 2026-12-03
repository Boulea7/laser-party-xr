package main

import (
	"encoding/xml"
	"strings"
	"testing"
)

func TestRenderQRSVGWellFormedAndMatchesMatrix(t *testing.T) {
	content := "http://192.168.1.23:8080/phone/?room=K7QM&token=RBU3DB5JMY26OEEL3X4CXEYF2Y"
	svgBytes, err := renderQRSVG(content)
	if err != nil {
		t.Fatalf("render: %v", err)
	}
	svg := string(svgBytes)
	if !strings.HasPrefix(svg, `<?xml version="1.0" encoding="UTF-8"?>`) {
		t.Fatal("missing XML header")
	}
	if !strings.Contains(svg, `<svg xmlns="http://www.w3.org/2000/svg"`) {
		t.Fatal("missing svg root with namespace")
	}
	if !strings.Contains(svg, `fill="#ffffff"`) || !strings.Contains(svg, `fill="#14181f"`) {
		t.Fatal("expected white background and dark modules")
	}

	// Must parse as well-formed XML.
	var doc struct {
		XMLName xml.Name `xml:"svg"`
		Path    []struct {
			D string `xml:"d,attr"`
		} `xml:"path"`
		Rect []struct {
			Fill string `xml:"fill,attr"`
		} `xml:"rect"`
	}
	if err := xml.Unmarshal(svgBytes, &doc); err != nil {
		t.Fatalf("SVG not well-formed XML: %v", err)
	}
	if len(doc.Path) != 1 {
		t.Fatalf("expected exactly one module path, got %d", len(doc.Path))
	}

	// Every dark module must produce one "M x y h1v1h-1z" command.
	dark, size, err := darkModuleCount(content)
	if err != nil {
		t.Fatal(err)
	}
	cmdCount := strings.Count(doc.Path[0].D, "M")
	if cmdCount != dark {
		t.Fatalf("path commands=%d but bitmap dark modules=%d (matrix %dx%d)", cmdCount, dark, size, size)
	}
	// viewBox must match the matrix dimension (symbol + quiet zone).
	if !strings.Contains(svg, `viewBox="0 0 `+itoa(size)+` `+itoa(size)+`"`) {
		t.Fatalf("viewBox should be %d", size)
	}
}

func TestRenderQRSVGShortContent(t *testing.T) {
	svg, err := renderQRSVG("https://example.com")
	if err != nil {
		t.Fatal(err)
	}
	if len(svg) < 100 || !strings.Contains(string(svg), "<path") {
		t.Fatalf("unexpected svg: %d bytes", len(svg))
	}
}

func TestITOA(t *testing.T) {
	cases := map[int]string{0: "0", 1: "1", 45: "45", -7: "-7", 320: "320"}
	for in, want := range cases {
		if got := itoa(in); got != want {
			t.Errorf("itoa(%d)=%q want %q", in, got, want)
		}
	}
}
