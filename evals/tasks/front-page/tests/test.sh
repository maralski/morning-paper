#!/bin/sh
mkdir -p /logs/verifier
python3 /checks/grade.py /out/result.json /tests/expected.json /logs/verifier
