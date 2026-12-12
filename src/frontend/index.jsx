import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, Heading, Inline, SectionMessage, Stack, Text, Textfield } from '@forge/react';
import { invoke } from '@forge/bridge';
import { untilDone } from './until-done';

const List = ({ items }) => (
  <Stack space="space.050">
    {(items && items.length ? items : ['nothing found']).map((line) => (
      <Text key={line}>{line}</Text>
    ))}
  </Stack>
);

const App = () => {
  const [projectKey, setProjectKey] = useState('');
  const [spaceKey, setSpaceKey] = useState('IMDEMO');
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [liveKey, setLiveKey] = useState('');
  const [check, setCheck] = useState(null);

  useEffect(() => {
    invoke('defaults').then((r) => {
      if (!r.ok) return;
      const projects = r.result.projects.map((p) => p.key);
      if (projects.length) setProjectKey(projects[0]);
      setHint(`Jira projects you can use: ${projects.join(', ') || 'none'}.`);
    });
  }, []);

  const showProgress = (sofar) => setMessage({ appearance: 'information', text: `Working: ${sofar.remaining} items left. Keep this page open.` });
  const repeatUntilDone = (fn, payload) => () => untilDone(() => invoke(fn, payload), showProgress);

  const run = async (call, summarise) => {
    setBusy(true);
    setMessage(null);
    let r;
    try {
      r = await call();
    } catch (error) {
      setBusy(false);
      setMessage({ appearance: 'warning', text: 'Approve the access request if one appeared, then click the button again. ' + String(error && error.message ? error.message : error) });
      return { ok: false };
    }
    setBusy(false);
    setMessage(r.ok ? { appearance: 'confirmation', text: summarise(r.result) } : { appearance: 'error', text: r.error });
    return r;
  };

  const onLoad = async () => {
    const r = await run(repeatUntilDone('load', { projectKey, spaceKey }), (x) =>
      `Created ${x.issuesCreated.length} issues (${x.issuesExisting} already existed), ${x.pagesCreated} runbook pages (${x.pagesExisting} already existed), ${x.changesSaved} change records. Live incident: ${x.liveIssueKey ?? 'none'}.${x.graph ? ` ${x.graph}` : ''}`,
    );
    if (r.ok && r.result.liveIssueKey) setLiveKey(r.result.liveIssueKey);
  };

  const onRemove = () =>
    run(repeatUntilDone('remove', { projectKey, spaceKey }), (x) => `Removed ${x.issuesDeleted} issues, ${x.pagesDeleted} runbook pages and ${x.changesDeleted} change records.${x.graph ? ` ${x.graph}` : ''}`).then(() => setLiveKey(''));

  const onCheck = async () => {
    const r = await run(() => invoke('selfCheck', { issueKey: liveKey }), (x) => `Ran the three read actions on ${x.issueKey}.`);
    if (r.ok) setCheck(r.result);
  };

  return (
    <Stack space="space.200">
      <Heading size="large">Incident Memory demo data</Heading>
      <Text>
        Creates fictional incidents (labelled im-demo), runbook pages and change records so you can try the agent. Everything is made up and can be removed here.
      </Text>
      <Text>Jira project key</Text>
      <Textfield value={projectKey} onChange={(e) => setProjectKey(e.target.value.toUpperCase())} />
      <Text>Confluence space key (must already exist)</Text>
      <Textfield value={spaceKey} onChange={(e) => setSpaceKey(e.target.value)} />
      {hint ? <Text>{hint}</Text> : null}
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={busy || !projectKey || !spaceKey} onClick={onLoad}>
          Load demo data
        </Button>
        <Button isDisabled={busy || !projectKey || !spaceKey} onClick={onRemove}>
          Remove demo data
        </Button>
      </Inline>
      {message ? <SectionMessage appearance={message.appearance}><Text>{message.text}</Text></SectionMessage> : null}
      <Heading size="medium">Check the actions against your data</Heading>
      <Text>Live incident issue key</Text>
      <Textfield value={liveKey} onChange={(e) => setLiveKey(e.target.value.toUpperCase())} />
      <Button isDisabled={busy || !liveKey} onClick={onCheck}>
        Run similar incidents, runbooks and recent changes
      </Button>
      {check ? (
        <Stack space="space.100">
          <Text>Similar incidents</Text>
          <List items={check.similar} />
          <Text>Runbooks</Text>
          <List items={check.runbooks} />
          <Text>Suspect changes</Text>
          <List items={check.changes} />
        </Stack>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
