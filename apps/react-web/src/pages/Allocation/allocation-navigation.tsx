import { NavLink } from "react-router-dom";
import styles from "./allocation-navigation.module.css";

export default function AllocationNavigation() {
  return <nav className={styles.navigation} aria-label="Allocation pages">
    <NavLink to="/allocation" end>Allocation explorer</NavLink>
    <NavLink to="/allocation/compare">Candidate comparison</NavLink>
    <NavLink to="/allocation/results">Saved results</NavLink>
    <NavLink to="/allocation/analytics">Run analytics</NavLink>
  </nav>;
}
