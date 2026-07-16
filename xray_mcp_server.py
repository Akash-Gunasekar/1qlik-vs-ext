"""
Xray Cloud MCP Server
Exposes all Xray test management tools via the Model Context Protocol.
Credentials are read from .env: XRAY_CLIENT_ID, XRAY_CLIENT_SECRET

All business logic lives in xray_tools.py — this file is a thin MCP wrapper.
"""

import json
from fastmcp import FastMCP
import xray_tools as x

mcp = FastMCP("xray")


# ===========================================================================
# TESTS
# ===========================================================================

@mcp.tool()
def get_test(issue_id: str) -> str:
    """Get a single Xray test by Jira issue ID or key."""
    return json.dumps(x.get_test(issue_id), indent=2)


@mcp.tool()
def get_tests(jql: str = "", project_id: str = "", limit: int = 10, start: int = 0) -> str:
    """List Xray tests, optionally filtered by JQL or project ID."""
    return json.dumps(x.get_tests(jql, project_id, limit, start), indent=2)


@mcp.tool()
def create_test(
    project_key: str,
    summary: str,
    test_type: str = "Manual",
    description: str = "",
    assignee: str = "",
    folder_path: str = "",
) -> str:
    """Create a new Xray test. test_type: 'Manual', 'Cucumber', or 'Generic'."""
    return json.dumps(x.create_test(project_key, summary, test_type, description, assignee, folder_path=folder_path), indent=2)


@mcp.tool()
def update_test(issue_id: str, test_type: str = "", gherkin_type: str = "") -> str:
    """Update an Xray test's type or gherkin type."""
    return json.dumps(x.update_test(issue_id, test_type, gherkin_type), indent=2)


@mcp.tool()
def get_test_steps(issue_id: str) -> str:
    """Get all steps for a given Xray Manual test."""
    return json.dumps(x.get_test_steps(issue_id), indent=2)


@mcp.tool()
def add_test_step(issue_id: str, action: str, data: str = "", result: str = "") -> str:
    """Add a new step to an Xray Manual test."""
    return json.dumps(x.add_test_step(issue_id, action, data, result), indent=2)


@mcp.tool()
def update_test_step(issue_id: str, step_id: str, action: str = "", data: str = "", result: str = "") -> str:
    """Update an existing step on an Xray Manual test."""
    return json.dumps(x.update_test_step(issue_id, step_id, action, data, result), indent=2)


@mcp.tool()
def delete_test_step(issue_id: str, step_id: str) -> str:
    """Delete a step from an Xray Manual test."""
    return json.dumps(x.delete_test_step(issue_id, step_id), indent=2)


# ===========================================================================
# PRECONDITIONS
# ===========================================================================

@mcp.tool()
def get_precondition(issue_id: str) -> str:
    """Get a single Xray precondition by issue ID."""
    return json.dumps(x.get_precondition(issue_id), indent=2)


@mcp.tool()
def get_preconditions(jql: str = "", project_id: str = "", limit: int = 10, start: int = 0) -> str:
    """List Xray preconditions, optionally filtered by JQL or project ID."""
    return json.dumps(x.get_preconditions(jql, project_id, limit, start), indent=2)


@mcp.tool()
def create_precondition(project_key: str, summary: str, definition: str = "", precondition_type: str = "Manual") -> str:
    """Create a new Xray precondition."""
    return json.dumps(x.create_precondition(project_key, summary, definition, precondition_type), indent=2)


@mcp.tool()
def add_preconditions_to_test(issue_id: str, precondition_issue_ids: str) -> str:
    """Add preconditions to a test (comma-separated precondition issue IDs)."""
    return json.dumps(x.add_preconditions_to_test(issue_id, precondition_issue_ids), indent=2)


@mcp.tool()
def remove_preconditions_from_test(issue_id: str, precondition_issue_ids: str) -> str:
    """Remove preconditions from a test (comma-separated precondition issue IDs)."""
    return json.dumps(x.remove_preconditions_from_test(issue_id, precondition_issue_ids), indent=2)


# ===========================================================================
# TEST PLANS
# ===========================================================================

@mcp.tool()
def get_test_plan(issue_id: str) -> str:
    """Get a single test plan with its tests and test executions."""
    return json.dumps(x.get_test_plan(issue_id), indent=2)


@mcp.tool()
def get_test_plans(jql: str = "", project_id: str = "", limit: int = 10, start: int = 0) -> str:
    """List Xray test plans."""
    return json.dumps(x.get_test_plans(jql, project_id, limit, start), indent=2)


@mcp.tool()
def create_test_plan(project_key: str, summary: str, test_issue_ids: str = "", description: str = "") -> str:
    """Create a new Xray test plan, optionally pre-populated with tests."""
    return json.dumps(x.create_test_plan(project_key, summary, test_issue_ids, description), indent=2)


@mcp.tool()
def add_tests_to_test_plan(issue_id: str, test_issue_ids: str) -> str:
    """Add tests to a test plan (comma-separated test issue IDs)."""
    return json.dumps(x.add_tests_to_test_plan(issue_id, test_issue_ids), indent=2)


@mcp.tool()
def remove_tests_from_test_plan(issue_id: str, test_issue_ids: str) -> str:
    """Remove tests from a test plan (comma-separated test issue IDs)."""
    return json.dumps(x.remove_tests_from_test_plan(issue_id, test_issue_ids), indent=2)


@mcp.tool()
def add_test_executions_to_test_plan(issue_id: str, test_exec_issue_ids: str) -> str:
    """Add test executions to a test plan (comma-separated execution issue IDs)."""
    return json.dumps(x.add_test_executions_to_test_plan(issue_id, test_exec_issue_ids), indent=2)


# ===========================================================================
# TEST EXECUTIONS
# ===========================================================================

@mcp.tool()
def get_test_execution(issue_id: str) -> str:
    """Get a single test execution with its test runs and statuses."""
    return json.dumps(x.get_test_execution(issue_id), indent=2)


@mcp.tool()
def get_test_executions(jql: str = "", project_id: str = "", limit: int = 10, start: int = 0) -> str:
    """List Xray test executions."""
    return json.dumps(x.get_test_executions(jql, project_id, limit, start), indent=2)


@mcp.tool()
def create_test_execution(
    project_key: str,
    summary: str,
    test_issue_ids: str = "",
    environments: str = "",
    description: str = "",
) -> str:
    """Create a new Xray test execution, optionally pre-populated with tests."""
    return json.dumps(x.create_test_execution(project_key, summary, test_issue_ids, environments, description), indent=2)


@mcp.tool()
def add_tests_to_test_execution(issue_id: str, test_issue_ids: str) -> str:
    """Add tests to a test execution (comma-separated test issue IDs)."""
    return json.dumps(x.add_tests_to_test_execution(issue_id, test_issue_ids), indent=2)


@mcp.tool()
def remove_tests_from_test_execution(issue_id: str, test_issue_ids: str) -> str:
    """Remove tests from a test execution (comma-separated test issue IDs)."""
    return json.dumps(x.remove_tests_from_test_execution(issue_id, test_issue_ids), indent=2)


# ===========================================================================
# TEST SETS
# ===========================================================================

@mcp.tool()
def get_test_set(issue_id: str) -> str:
    """Get a single test set with all its tests."""
    return json.dumps(x.get_test_set(issue_id), indent=2)


@mcp.tool()
def get_test_sets(jql: str = "", project_id: str = "", limit: int = 10, start: int = 0) -> str:
    """List Xray test sets."""
    return json.dumps(x.get_test_sets(jql, project_id, limit, start), indent=2)


@mcp.tool()
def create_test_set(project_key: str, summary: str, test_issue_ids: str = "") -> str:
    """Create a new Xray test set, optionally pre-populated with tests."""
    return json.dumps(x.create_test_set(project_key, summary, test_issue_ids), indent=2)


@mcp.tool()
def add_tests_to_test_set(issue_id: str, test_issue_ids: str) -> str:
    """Add tests to a test set (comma-separated test issue IDs)."""
    return json.dumps(x.add_tests_to_test_set(issue_id, test_issue_ids), indent=2)


@mcp.tool()
def remove_tests_from_test_set(issue_id: str, test_issue_ids: str) -> str:
    """Remove tests from a test set (comma-separated test issue IDs)."""
    return json.dumps(x.remove_tests_from_test_set(issue_id, test_issue_ids), indent=2)


# ===========================================================================
# TEST RUNS
# ===========================================================================

@mcp.tool()
def get_test_run(test_run_id: str) -> str:
    """Get a specific test run including steps, status, and defects."""
    return json.dumps(x.get_test_run(test_run_id), indent=2)


@mcp.tool()
def get_test_runs(test_issue_id: str, limit: int = 10, start: int = 0) -> str:
    """Get all test runs for a specific test issue across all executions."""
    return json.dumps(x.get_test_runs(test_issue_id, limit, start), indent=2)


@mcp.tool()
def update_test_run_status(test_run_id: str, status: str) -> str:
    """Update the status of a test run ('PASS', 'FAIL', 'TODO', 'EXECUTING')."""
    return json.dumps(x.update_test_run_status(test_run_id, status), indent=2)


@mcp.tool()
def add_test_run_comment(test_run_id: str, comment: str) -> str:
    """Add or update the comment on a test run."""
    return json.dumps(x.add_test_run_comment(test_run_id, comment), indent=2)


@mcp.tool()
def reset_test_run(test_run_id: str) -> str:
    """Reset a test run back to TODO status, clearing all step results."""
    return json.dumps(x.reset_test_run(test_run_id), indent=2)


@mcp.tool()
def update_test_step_status(test_run_id: str, step_id: str, status: str, actual_result: str = "") -> str:
    """Update the status of a step within a test run."""
    return json.dumps(x.update_test_step_status(test_run_id, step_id, status, actual_result), indent=2)


@mcp.tool()
def add_defect_to_test_run(test_run_id: str, defect_issue_ids: str) -> str:
    """Link defect issues to a test run (comma-separated issue IDs/keys)."""
    return json.dumps(x.add_defect_to_test_run(test_run_id, defect_issue_ids), indent=2)


@mcp.tool()
def remove_defect_from_test_run(test_run_id: str, defect_issue_ids: str) -> str:
    """Remove linked defects from a test run (comma-separated issue IDs/keys)."""
    return json.dumps(x.remove_defect_from_test_run(test_run_id, defect_issue_ids), indent=2)


# ===========================================================================
# TEST REPOSITORY (Folders)
# ===========================================================================

@mcp.tool()
def get_folder(project_id: str, path: str = "/") -> str:
    """Get a test repository folder and its direct sub-folders. project_id must be the numeric Jira project ID (e.g. '12431' for ONEQLIK)."""
    return json.dumps(x.get_folder(project_id, path), indent=2)


@mcp.tool()
def get_folders(project_id: str) -> str:
    """Get all test repository folders for a project. project_id must be the numeric Jira project ID (e.g. '12431' for ONEQLIK)."""
    return json.dumps(x.get_folders(project_id), indent=2)


@mcp.tool()
def create_folder(project_id: str, path: str) -> str:
    """Create a new folder in the test repository (e.g. path='/Regression/Login')."""
    return json.dumps(x.create_folder(project_id, path), indent=2)


@mcp.tool()
def update_folder(project_id: str, path: str, new_name: str) -> str:
    """Rename a test repository folder."""
    return json.dumps(x.update_folder(project_id, path, new_name), indent=2)


@mcp.tool()
def delete_folder(project_id: str, path: str) -> str:
    """Delete a test repository folder (tests are moved to root)."""
    return json.dumps(x.delete_folder(project_id, path), indent=2)


@mcp.tool()
def move_tests_to_folder(project_id: str, test_issue_ids: str, folder_path: str) -> str:
    """Move tests into a test repository folder (comma-separated test issue IDs)."""
    return json.dumps(x.move_tests_to_folder(project_id, test_issue_ids, folder_path), indent=2)


@mcp.tool()
def move_folder(project_id: str, path: str, destination_path: str) -> str:
    """Move a test repository folder to a new parent path."""
    return json.dumps(x.move_folder(project_id, path, destination_path), indent=2)


# ===========================================================================
# IMPORT — multiple result formats
# ===========================================================================

@mcp.tool()
def import_execution_results(results_json: str, project_key: str = "", test_exec_key: str = "") -> str:
    """Import test execution results in Xray JSON format."""
    return json.dumps(x.import_execution_results(results_json, project_key, test_exec_key), indent=2)


@mcp.tool()
def import_execution_results_cucumber(results_json: str, project_key: str = "", test_exec_key: str = "") -> str:
    """Import Cucumber JSON test results into Xray."""
    return json.dumps(x.import_execution_results_cucumber(results_json, project_key, test_exec_key), indent=2)


@mcp.tool()
def import_execution_results_junit(results_xml: str, project_key: str = "", test_exec_key: str = "") -> str:
    """Import JUnit XML test results into Xray."""
    return json.dumps(x.import_execution_results_junit(results_xml, project_key, test_exec_key), indent=2)


@mcp.tool()
def import_execution_results_nunit(results_xml: str, project_key: str = "", test_exec_key: str = "") -> str:
    """Import NUnit XML test results into Xray."""
    return json.dumps(x.import_execution_results_nunit(results_xml, project_key, test_exec_key), indent=2)


@mcp.tool()
def import_execution_results_testng(results_xml: str, project_key: str = "", test_exec_key: str = "") -> str:
    """Import TestNG XML test results into Xray."""
    return json.dumps(x.import_execution_results_testng(results_xml, project_key, test_exec_key), indent=2)


@mcp.tool()
def import_execution_results_robot(results_xml: str, project_key: str = "", test_exec_key: str = "") -> str:
    """Import Robot Framework XML test results into Xray."""
    return json.dumps(x.import_execution_results_robot(results_xml, project_key, test_exec_key), indent=2)


@mcp.tool()
def import_execution_results_behave(results_json: str, project_key: str = "", test_exec_key: str = "") -> str:
    """Import Behave JSON test results into Xray."""
    return json.dumps(x.import_execution_results_behave(results_json, project_key, test_exec_key), indent=2)


# ===========================================================================
# CONFIG / METADATA
# ===========================================================================

@mcp.tool()
def get_test_statuses(project_id: str = "") -> str:
    """Get all available test run statuses (Pass, Fail, custom statuses)."""
    return json.dumps(x.get_test_statuses(project_id), indent=2)


@mcp.tool()
def get_test_environments(exec_issue_id: str) -> str:
    """Get the test environments assigned to a specific test execution. In Xray Cloud, environments are per-execution — pass the test execution Jira issue ID/key."""
    return json.dumps(x.get_test_environments(exec_issue_id), indent=2)


# ===========================================================================
# Entry point
# ===========================================================================

if __name__ == "__main__":
    mcp.run()
