using UnityEngine;

namespace TownGame
{
    /// <summary>找到身边最近的可交互物。交互键只在这里处理，避免同一帧上车又下车。</summary>
    [RequireComponent(typeof(PlayerDriver))]
    public class PlayerInteractor : MonoBehaviour
    {
        public float radius = 1.8f;
        public float centerHeight = 0.9f;

        readonly Collider[] nearby = new Collider[24];
        IInteractable current;

        public PlayerDriver Driver { get; private set; }

        /// <summary>交互按钮上的文字；没有可做的事时为 null。</summary>
        public string Prompt
        {
            get
            {
                if (Driver.IsDriving) return Driver.CanExit ? "下车" : null;
                return current?.Prompt;
            }
        }

        void Awake()
        {
            Driver = GetComponent<PlayerDriver>();
        }

        void Update()
        {
            bool pressed = GameInput.Instance.InteractPressed;
            if (Driver.IsDriving)
            {
                current = null;
                if (pressed) Driver.TryExit();
                return;
            }

            current = FindNearest();
            if (pressed && current != null) current.Interact(this);
        }

        IInteractable FindNearest()
        {
            Vector3 center = transform.position + Vector3.up * centerHeight;
            int count = Physics.OverlapSphereNonAlloc(center, radius, nearby);
            IInteractable best = null;
            float bestDistance = float.MaxValue;
            for (int i = 0; i < count; i++)
            {
                IInteractable item = nearby[i].GetComponentInParent<IInteractable>();
                if (item == null || !item.CanInteract) continue;
                float distance = (nearby[i].bounds.ClosestPoint(center) - center).sqrMagnitude;
                if (distance < bestDistance)
                {
                    bestDistance = distance;
                    best = item;
                }
            }
            return best;
        }
    }
}
