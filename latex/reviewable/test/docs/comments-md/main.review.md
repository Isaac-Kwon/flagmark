# review: main.pdf · J. Doe, M. Kwon · sha256:a1b2c3d4 · lineAlgo:1
---
[1p]
Page comment: the figures are too small overall.

line 3-4 · src main.tex:11
```
source position is the second line of the paragraph
```
Special characters print as they are: \ { } $ & # ^ _ % ~ < > | and "quotes",
café, naïve, Ærø.

A second paragraph of the same comment.

line 6 · src chapters/body.tex:1
```
The first stacked paragraph is short.
```
A long comment on the first stacked paragraph. It goes on long enough that the margin note has to be cut after a few lines, so that it ends with an ellipsis while the list at the end of the document still shows every word of it, including the last sentence. The last sentence ends here.

line 7 · area 10,20,90,30 · src chapters/body.tex:3-3 · future x
```
The second stacked paragraph is short too.
```
A comment on the second stacked paragraph; its note is pushed below the first one.

line 8 · src ./chapters/body.tex:5
~~~
The third stacked paragraph closes the stack.
~~~
A comment on the third stacked paragraph.

line 10 · src chapters/body.tex:8
````
The list item that ```a reviewer``` commented on.
````
```latex
\item The list item that a reviewer commented on.
```
A comment on a list item.

line 12 · src chapters/body.tex:13
```
A paragraph inside a minipage
```
A comment inside a minipage: the label goes to the paragraph that holds the minipage.

line 14
```
consectetur adipiscing elit
```
A comment without a source position appears in the list only.

---
[3p]
A page comment on page three, written before page two in the file.

---
[2p]
line 20 · src chapters/body.tex:77
```
source range covers these two lines.
```
A comment on the paragraph on the second page.

line 30 · src main.tex:19
```
A caption that a reviewer commented on.
```
A comment on the caption: it belongs to the paragraph of the figure body (label only).

line 31 · src main.tex:20
```
The closing paragraph
```
No paragraph covers line 20 (the end of the figure), so the comment goes to the next paragraph that begins after it.

---
[2p]
line 40 · src chapters/missing.tex:3
```
text of a file that is not part of the document
```
A comment on a file that is not in the document is only listed.

---
## Export history
- 2026-12-01T14:03+09:00 · J. Doe · sha256:a1b2c3d4
- 2026-12-02T09:12+09:00 · M. Kwon · sha256:a1b2c3d4
