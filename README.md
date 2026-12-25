# Family Book Finder

A small static web app for finding books on shelves at home: search by
title or author, browse by shelf, or tap a pin on a schematic floor plan.

The catalog data is encrypted (AES-GCM, key derived from a family code
with PBKDF2) and decrypted entirely in the browser. This repository
contains only the app shell and the encrypted data blob — no catalog
contents in plaintext.

Vanilla HTML/CSS/JS, no build step. Hosted with GitHub Pages.
