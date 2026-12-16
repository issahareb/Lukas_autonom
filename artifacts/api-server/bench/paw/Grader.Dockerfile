FROM python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
RUN pip install --no-cache-dir --only-binary=:all: cffi==2.1.1 clarabel==0.11.1 cloudpickle==3.1.3 ConfigSpace==1.2.2 cvxpy==1.7.5 et_xmlfile==2.0.0 iniconfig==2.3.1 Jinja2==3.1.6 joblib==1.6.0 MarkupSafe==3.0.4 more-itertools==11.2.1 networkx==3.7 numpy==2.3.5 openpyxl==3.1.5 osqp==1.1.3 packaging==26.4 pandas==2.3.3 pluggy==1.7.0 pycparser==3.12 Pygments==2.21.0 pyparsing==3.3.3 pyperplan==2.1 pytest==8.4.2 python-dateutil==4.0.0 pytz==2026.6 PyYAML==6.0.3 scipy==1.18.1 scs==3.3.2 setuptools==84.2.1 typing_extensions==4.16.0 tzdata==2026.6 unified_planning==1.3.0 up-pyperplan==1.1.0 wheel==0.48.0 && pip check
USER 65534:65534
WORKDIR /tmp
